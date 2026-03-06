"""
시장조사 프로그램 - 백엔드 서버
공공데이터포털 API를 활용한 지역 시장 분석 도구
"""
import os
import json
from flask import Flask, render_template, jsonify, request
from flask_cors import CORS
from dotenv import load_dotenv
import requests
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed

load_dotenv()

app = Flask(__name__)
CORS(app)

API_KEY = os.getenv('DATA_GO_KR_API_KEY', '')
BASE_URL = 'https://apis.data.go.kr'

# 지역명 매핑 (API 응답의 약칭 ↔ 전체 이름)
REGION_SHORT_TO_FULL = {
    '계': '전국', '합계': '전국', '전국': '전국',
    '서울': '서울특별시', '부산': '부산광역시', '대구': '대구광역시',
    '인천': '인천광역시', '광주': '광주광역시', '대전': '대전광역시',
    '울산': '울산광역시', '세종': '세종특별자치시', '경기': '경기도',
    '강원': '강원특별자치도', '충북': '충청북도', '충남': '충청남도',
    '전북': '전북특별자치도', '전남': '전라남도', '경북': '경상북도',
    '경남': '경상남도', '제주': '제주특별자치도',
}
# 전체 이름도 매핑에 포함
for v in list(REGION_SHORT_TO_FULL.values()):
    REGION_SHORT_TO_FULL[v] = v

# 시도 행정기관코드 (10자리)
SIDO_ADMIN_CODES = {
    '서울특별시': '1100000000', '부산광역시': '2600000000',
    '대구광역시': '2700000000', '인천광역시': '2800000000',
    '광주광역시': '2900000000', '대전광역시': '3000000000',
    '울산광역시': '3100000000', '세종특별자치시': '3600000000',
    '경기도': '4100000000', '강원특별자치도': '4200000000',
    '충청북도': '4300000000', '충청남도': '4400000000',
    '전북특별자치도': '4500000000', '전라남도': '4600000000',
    '경상북도': '4700000000', '경상남도': '4800000000',
    '제주특별자치도': '5000000000',
}
ADMIN_CODE_TO_SIDO = {v: k for k, v in SIDO_ADMIN_CODES.items()}

# 시도 2자리 코드 (소상공인 sdsc2 API용 ctprvnCd)
SIDO_CTPRVN_CODES = {
    '서울특별시': '11', '부산광역시': '26', '대구광역시': '27',
    '인천광역시': '28', '광주광역시': '29', '대전광역시': '30',
    '울산광역시': '31', '세종특별자치시': '36', '경기도': '41',
    '강원특별자치도': '51', '충청북도': '43', '충청남도': '44',
    '전북특별자치도': '52', '전라남도': '46', '경상북도': '47',
    '경상남도': '48', '제주특별자치도': '50',
}

# ============================================================
# 지역 코드 데이터 (행정구역)
# ============================================================

def load_region_data():
    """지역 코드 데이터 로드"""
    data_path = os.path.join(os.path.dirname(__file__), 'static', 'data', 'regions.json')
    if os.path.exists(data_path):
        with open(data_path, 'r', encoding='utf-8') as f:
            return json.load(f)
    return {}

# ============================================================
# 업종 코드 데이터
# ============================================================

def load_industry_data():
    """업종 코드 데이터 로드"""
    data_path = os.path.join(os.path.dirname(__file__), 'static', 'data', 'industries.json')
    if os.path.exists(data_path):
        with open(data_path, 'r', encoding='utf-8') as f:
            return json.load(f)
    return {}

# ============================================================
# 라우트
# ============================================================

@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/regions')
def get_regions():
    """행정구역 목록 반환"""
    regions = load_region_data()
    return jsonify(regions)


@app.route('/api/industries')
def get_industries():
    """업종 목록 반환"""
    industries = load_industry_data()
    return jsonify(industries)


@app.route('/api/industries/search')
def search_industries():
    """업종 검색 (유사 업종 포함)"""
    query = request.args.get('q', '').strip()
    if not query:
        return jsonify([])

    industries = load_industry_data()
    results = []

    for category in industries.get('categories', []):
        for item in category.get('items', []):
            name = item.get('name', '')
            keywords = item.get('keywords', [])
            # 이름 매칭
            if query in name:
                results.append({**item, 'category': category['name'], 'match_type': 'exact'})
            # 키워드 매칭 (유사 업종)
            elif any(query in kw or kw in query for kw in keywords):
                results.append({**item, 'category': category['name'], 'match_type': 'similar'})

    # 정확 매칭 우선 정렬
    results.sort(key=lambda x: 0 if x['match_type'] == 'exact' else 1)
    return jsonify(results)


@app.route('/api/population/movement')
def population_movement():
    """
    인구이동 데이터 조회
    행정안전부_지역별 인구이동 현황 API
    End Point: https://apis.data.go.kr/1741000/ppltnDataStus
    - 전입/전출 행정기관코드, 통계년월 기준
    - 총인구수, 남/여, 만0세~110세이상 연령별 데이터
    """
    if not API_KEY:
        return jsonify(_demo_population_movement(request.args))

    sido = request.args.get('sido', '')
    year = request.args.get('year', '2024')
    month = request.args.get('month', '')
    age_from = int(request.args.get('age_from', '0') or '0')
    age_to = int(request.args.get('age_to', '110') or '110')

    # 조회기간 설정 (최대 3개월)
    if month:
        srch_fr = f'{year}{month.zfill(2)}'
        srch_to = srch_fr
    else:
        srch_fr = f'{year}10'
        srch_to = f'{year}12'

    try:
        parsed = _fetch_population_movement(sido, srch_fr, srch_to, age_from, age_to)
        if parsed and parsed.get('data'):
            parsed['year'] = year
            parsed['month'] = month
            return jsonify(parsed)
    except Exception:
        pass

    return jsonify(_demo_population_movement(request.args))


def _fetch_population_movement(sido, srch_fr, srch_to, age_from=0, age_to=110):
    """인구이동 데이터를 API에서 가져와 집계"""
    url = f'{BASE_URL}/1741000/ppltnDataStus/selectPpltnDataStus'
    regions = load_region_data()
    sido_coords = {r['name']: (r['lat'], r['lng']) for r in regions.get('sido', [])}

    # 특정 시도 선택 시 해당 시도 vs 다른 모든 시도
    if sido and sido in SIDO_ADMIN_CODES:
        target_code = SIDO_ADMIN_CODES[sido]
        other_codes = {k: v for k, v in SIDO_ADMIN_CODES.items() if k != sido}

        inflow_data = {}  # 다른 시도 → 선택 시도 (전입)
        outflow_data = {}  # 선택 시도 → 다른 시도 (전출)

        def fetch_pair(other_name, other_code, direction):
            if direction == 'in':
                p = {'mvinAdmmCd': target_code, 'mvtAdmmCd': other_code}
            else:
                p = {'mvinAdmmCd': other_code, 'mvtAdmmCd': target_code}
            p.update({
                'serviceKey': API_KEY, 'srchFrYm': srch_fr, 'srchToYm': srch_to,
                'lv': '1', 'type': 'json', 'numOfRows': '100', 'pageNo': '1',
            })
            try:
                r = requests.get(url, params=p, timeout=10)
                if r.status_code == 200:
                    return direction, other_name, r.json()
            except Exception:
                pass
            return direction, other_name, None

        # 병렬 호출
        with ThreadPoolExecutor(max_workers=8) as executor:
            futures = []
            for other_name, other_code in other_codes.items():
                futures.append(executor.submit(fetch_pair, other_name, other_code, 'in'))
                futures.append(executor.submit(fetch_pair, other_name, other_code, 'out'))

            for future in as_completed(futures):
                direction, other_name, raw = future.result()
                if not raw:
                    continue
                items = _extract_items(raw)
                total = _sum_age_filtered(items, age_from, age_to)
                if direction == 'in':
                    inflow_data[other_name] = total
                else:
                    outflow_data[other_name] = total

        result = []
        for name in SIDO_ADMIN_CODES:
            if name == sido:
                continue
            lat, lng = sido_coords.get(name, (36.5, 127.5))
            inf = inflow_data.get(name, {'total': 0, 'male': 0, 'female': 0})
            out = outflow_data.get(name, {'total': 0, 'male': 0, 'female': 0})
            result.append({
                'name': name, 'lat': lat, 'lng': lng,
                'inflow': inf['total'], 'outflow': out['total'],
                'net': inf['total'] - out['total'],
                'male_in': inf['male'], 'female_in': inf['female'],
                'male_out': out['male'], 'female_out': out['female'],
            })
        return {'status': 'live', 'data': result, 'target': sido}

    else:
        # 시도 미선택: 서울 기준으로 간략 조회 (대표 데이터)
        return _fetch_population_movement('서울특별시', srch_fr, srch_to, age_from, age_to)


def _extract_items(raw):
    """API 응답에서 items 추출"""
    items = raw.get('Response', {}).get('items', {})
    if isinstance(items, str) and items == '':
        return []
    item_list = items.get('item', [])
    if isinstance(item_list, dict):
        item_list = [item_list]
    return item_list


def _sum_age_filtered(items, age_from=0, age_to=110):
    """아이템 리스트에서 연령 필터링 후 합산"""
    total = 0
    male = 0
    female = 0

    for item in items:
        if age_from == 0 and age_to >= 110:
            # 전체 연령: 합계 필드 사용
            total += int(item.get('totNmprCnt', 0) or 0)
            male += int(item.get('maleNmprCnt', 0) or 0)
            female += int(item.get('femlNmprCnt', 0) or 0)
        else:
            # 연령별 필터링
            for age in range(age_from, min(age_to + 1, 111)):
                m = int(item.get(f'male{age}AgeNmprCnt', 0) or 0)
                f = int(item.get(f'feml{age}AgeNmprCnt', 0) or 0)
                male += m
                female += f
                total += m + f

    return {'total': total, 'male': male, 'female': female}


@app.route('/api/business/count')
def business_count():
    """
    업종별 사업체 수 조회
    소상공인시장진흥공단_상가(상권)정보 OpenAPI (sdsc2)
    - 시도 미선택: 전국 17개 시도별 조회
    - 시도 선택 + 시군구 미선택(전체): 해당 시도 내 시군구별 조회
    - 시도+시군구 선택: 해당 시군구 1건 조회
    """
    if not API_KEY:
        return jsonify(_demo_business_count(request.args))

    industry = request.args.get('industry', '')
    sido = request.args.get('sido', '')
    sigungu = request.args.get('sigungu', '')

    industry_code = _get_industry_code(industry) if industry else 'I2'

    try:
        regions = load_region_data()
        sido_coords = {r['name']: (r['lat'], r['lng']) for r in regions.get('sido', [])}
        url = f'{BASE_URL}/B553077/api/open/sdsc2/storeListInDong'
        result = []

        def fetch_count(name, div_id, key_val, lat, lng):
            params = {
                'ServiceKey': API_KEY, 'numOfRows': '1', 'pageNo': '1',
                'divId': div_id, 'key': key_val,
                'indsLclsCd': industry_code, 'type': 'json',
            }
            try:
                r = requests.get(url, params=params, timeout=10)
                if r.status_code == 200:
                    data = r.json()
                    if data.get('header', {}).get('resultCode') == '00':
                        return name, data['body'].get('totalCount', 0), lat, lng
            except Exception:
                pass
            return name, 0, lat, lng

        if sido and sido in SIDO_CTPRVN_CODES:
            sido_code = SIDO_CTPRVN_CODES[sido]

            if sigungu and sigungu != '전체':
                # 특정 시군구 1건 조회
                sigungu_list = regions.get('sigungu', {}).get(sido_code, [])
                sg = next((s for s in sigungu_list if s['name'] == sigungu), None)
                if sg:
                    _, count, lat, lng = fetch_count(
                        sigungu, 'signguCd', sg['code'], sg['lat'], sg['lng'])
                    result.append({'name': sigungu, 'lat': lat, 'lng': lng, 'count': count})
            else:
                # 시도 내 전체 시군구별 조회
                sigungu_list = regions.get('sigungu', {}).get(sido_code, [])
                if sigungu_list:
                    with ThreadPoolExecutor(max_workers=10) as executor:
                        futures = [
                            executor.submit(fetch_count,
                                            sg['name'], 'signguCd', sg['code'],
                                            sg['lat'], sg['lng'])
                            for sg in sigungu_list
                        ]
                        for future in as_completed(futures):
                            name, count, lat, lng = future.result()
                            result.append({'name': name, 'lat': lat, 'lng': lng, 'count': count})
                else:
                    # 시군구 데이터 없으면 시도 단위 1건
                    lat, lng = sido_coords.get(sido, (36.5, 127.5))
                    _, count, lat, lng = fetch_count(
                        sido, 'ctprvnCd', sido_code, lat, lng)
                    result.append({'name': sido, 'lat': lat, 'lng': lng, 'count': count})
        else:
            # 전국 시도별 조회
            with ThreadPoolExecutor(max_workers=8) as executor:
                futures = [
                    executor.submit(fetch_count,
                                    name, 'ctprvnCd', code,
                                    *sido_coords.get(name, (36.5, 127.5)))
                    for name, code in SIDO_CTPRVN_CODES.items()
                ]
                for future in as_completed(futures):
                    name, count, lat, lng = future.result()
                    result.append({'name': name, 'lat': lat, 'lng': lng, 'count': count})

        if any(d['count'] > 0 for d in result):
            return jsonify({
                'status': 'live',
                'industry': industry or '음식',
                'industryCode': industry_code,
                'data': result,
                'total': sum(d['count'] for d in result),
            })
    except Exception:
        pass

    return jsonify(_demo_business_count(request.args))


@app.route('/api/store/list')
def store_list():
    """
    상가 목록 조회
    소상공인시장진흥공단_상가(상권)정보 API (sdsc2)
    divId: ctprvnCd(시도), signguCd(시군구), adongCd(행정동)
    """
    if not API_KEY:
        return jsonify(_demo_store_list(request.args))

    industry = request.args.get('industry', '')
    sido = request.args.get('sido', '')
    sigungu = request.args.get('sigungu', '')
    dong = request.args.get('dong', '')
    page = request.args.get('page', '1')

    try:
        url = f'{BASE_URL}/B553077/api/open/sdsc2/storeListInDong'
        params = {
            'ServiceKey': API_KEY,
            'numOfRows': '100',
            'pageNo': page,
            'type': 'json',
        }

        # 우선순위: 행정동 > 시군구 > 시도
        if dong:
            params['divId'] = 'adongCd'
            params['key'] = dong
        elif sigungu and sigungu != '전체' and sido and sido in SIDO_CTPRVN_CODES:
            # 시군구 코드 찾기
            regions = load_region_data()
            sido_code = SIDO_CTPRVN_CODES[sido]
            sigungu_list = regions.get('sigungu', {}).get(sido_code, [])
            sg = next((s for s in sigungu_list if s['name'] == sigungu), None)
            if sg:
                params['divId'] = 'signguCd'
                params['key'] = sg['code']
            else:
                params['divId'] = 'ctprvnCd'
                params['key'] = sido_code
        elif sido and sido in SIDO_CTPRVN_CODES:
            params['divId'] = 'ctprvnCd'
            params['key'] = SIDO_CTPRVN_CODES[sido]
        else:
            params['divId'] = 'ctprvnCd'
            params['key'] = '11'  # 기본: 서울

        if industry:
            industry_code = _get_industry_code(industry)
            if industry_code:
                params['indsLclsCd'] = industry_code

        response = requests.get(url, params=params, timeout=15)
        if response.status_code == 200:
            try:
                raw = response.json()
                parsed = _parse_sdsc2_list(raw)
                if parsed:
                    return jsonify(parsed)
            except json.JSONDecodeError:
                pass
    except requests.RequestException:
        pass

    return jsonify(_demo_store_list(request.args))


@app.route('/api/population/density')
def population_density():
    """
    주민등록 인구 데이터
    행정안전부_통계연보_지역별 주민등록인구 API
    - 지역, 인구수 계, 세대수, 남자/여자 인구 수 등
    """
    if not API_KEY:
        return jsonify(_demo_population_density(request.args))

    sido = request.args.get('sido', '')
    sigungu = request.args.get('sigungu', '')

    try:
        # 행정안전부 통계연보 지역별 주민등록인구 API
        url = f'{BASE_URL}/1741000/RegistrationPopulationByRegion/getRegistrationPopulationByRegion'
        params = {
            'ServiceKey': API_KEY,
            'numOfRows': '302',
            'pageNo': '1',
            'type': 'json',
        }

        response = requests.get(url, params=params, timeout=15)
        if response.status_code == 200:
            try:
                raw = response.json()
                parsed = _parse_mois_density(raw, sido)
                if parsed:
                    return jsonify(parsed)
            except (json.JSONDecodeError, KeyError):
                pass
    except requests.RequestException:
        pass

    return jsonify(_demo_population_density(request.args))


def _parse_mois_density(raw, filter_sido=''):
    """행정안전부 통계연보 API 응답 변환
    API 응답 구조: {"RegistrationPopulationByRegion":[{"head":[...]},{"row":[...]}]}
    row 필드: wrttimeid(년도), seq, regi(지역), population_tot, population_man, population_female, houshol
    """
    try:
        data_list = raw.get('RegistrationPopulationByRegion', [])
        if len(data_list) < 2:
            return None
        rows = data_list[1].get('row', [])
        if not rows:
            return None

        # 최신 연도 찾기
        latest_year = max(r['wrttimeid'] for r in rows)

        # 최신 연도 데이터만 필터
        latest_rows = [r for r in rows if r['wrttimeid'] == latest_year]

        regions = load_region_data()
        sido_coords = {r['name']: (r['lat'], r['lng']) for r in regions.get('sido', [])}

        # 면적 데이터 (km²)
        area_data = {
            '서울특별시': 605.2, '부산광역시': 770.1, '대구광역시': 883.5,
            '인천광역시': 1063.3, '광주광역시': 501.1, '대전광역시': 539.6,
            '울산광역시': 1062.0, '세종특별자치시': 465.2, '경기도': 10183.5,
            '강원특별자치도': 16873.5, '충청북도': 7407.0, '충청남도': 8226.0,
            '전북특별자치도': 8069.0, '전라남도': 12344.0, '경상북도': 19033.0,
            '경상남도': 10540.0, '제주특별자치도': 1850.0,
        }

        result = []
        for row in latest_rows:
            regi = row.get('regi', '')
            full_name = REGION_SHORT_TO_FULL.get(regi, regi)

            # '전국'(합계) 행 제외
            if full_name == '전국':
                continue

            # 시도 필터 적용
            if filter_sido and filter_sido != full_name:
                continue

            lat, lng = sido_coords.get(full_name, (36.5, 127.5))
            population = int(row.get('population_tot', 0) or 0)
            male = int(row.get('population_man', 0) or 0)
            female = int(row.get('population_female', 0) or 0)
            households = int(row.get('houshol', 0) or 0)
            area = area_data.get(full_name, 0)
            density = round(population / area) if area > 0 else 0

            result.append({
                'name': full_name, 'lat': lat, 'lng': lng,
                'population': population,
                'male': male, 'female': female,
                'households': households,
                'area': area, 'density': density,
            })

        return {'status': 'live', 'year': latest_year, 'data': result}
    except Exception:
        return None


# ============================================================
# 업종 코드 매핑 & API 응답 파싱 헬퍼
# ============================================================

def _get_industry_code(industry_name):
    """업종명을 소상공인 sdsc2 API 대분류 코드로 변환
    실제 API 코드: I2=음식, G2=소매, I1=숙박, Q1=보건의료, L1=부동산,
    P1=교육, S2=수리·개인, R1=예술·스포츠, K1=금융·보험, J1=정보통신 등
    """
    code_map = {
        '음식': 'I2', '한식': 'I2', '중식': 'I2', '일식': 'I2', '양식': 'I2',
        '카페': 'I2', '커피': 'I2', '제과': 'I2', '패스트푸드': 'I2', '치킨': 'I2',
        '소매': 'G2', '편의점': 'G2', '슈퍼': 'G2', '마트': 'G2',
        '의류': 'G2', '화장품': 'G2', '약국': 'G2', '도매': 'G1',
        '부동산': 'L1', '학원': 'P1', '교육': 'P1',
        '병원': 'Q1', '의원': 'Q1', '보건': 'Q1', '약': 'Q1',
        '복지': 'Q2', '미용': 'S2', '세탁': 'S2', '수리': 'S2',
        '숙박': 'I1', '호텔': 'I1', '모텔': 'I1', '펜션': 'I1',
        '스포츠': 'R1', '헬스': 'R1', '예술': 'R1', '오락': 'R1',
        '금융': 'K1', '보험': 'K1', '은행': 'K1',
        '건설': 'F1', '제조': 'C1', '운수': 'H1', '정보': 'J1', 'IT': 'J1',
    }
    for keyword, code in code_map.items():
        if keyword in industry_name:
            return code
    return 'I2'  # 기본: 음식


def _parse_sdsc2_list(raw):
    """소상공인 OpenAPI(sdsc2) 응답에서 상가 목록 파싱"""
    try:
        body = raw.get('body', {})
        items = body.get('items', [])
        if not items:
            return None

        result = []
        for item in items:
            lat = float(item.get('lat', 0) or 0)
            lng = float(item.get('lon', 0) or 0)
            if lat == 0 or lng == 0:
                continue
            result.append({
                'name': item.get('bizesNm', ''),
                'lat': lat, 'lng': lng,
                'address': item.get('rdnmAdr', '') or item.get('lnoAdr', ''),
                'industry': item.get('indsMclsNm', ''),
                'type': item.get('indsLclsNm', ''),
            })

        return {
            'status': 'live',
            'data': result,
            'totalCount': body.get('totalCount', len(result)),
        }
    except Exception:
        return None


def _parse_file_store_count(raw, sido='', dong=''):
    """소상공인 파일데이터 API 응답에서 업소수 파싱"""
    try:
        rows = raw.get('data', [])
        if not rows:
            return None

        region_counts = {}
        for row in rows:
            city = row.get('시도', '')
            neighborhood = row.get('읍면동', '')
            count = int(row.get('업소수', 0) or 0)

            if sido and sido not in city and city not in sido:
                continue
            if dong and dong not in neighborhood:
                continue

            key = city
            if key not in region_counts:
                region_counts[key] = {'name': key, 'count': 0}
            region_counts[key]['count'] += count

        result = list(region_counts.values())
        return {
            'status': 'live (file)',
            'data': result,
            'total': sum(d['count'] for d in result),
        }
    except Exception:
        return None


# ============================================================
# 데모 데이터 (API 키 없을 때 사용)
# ============================================================

def _demo_population_movement(args):
    """인구이동 데모 데이터 (행정안전부 형식 - 연령대별 포함)"""
    age_from = int(args.get('age_from', '0') or '0')
    age_to = int(args.get('age_to', '110') or '110')

    # 전체 인구 기본 데이터
    base = [
        {'name': '서울특별시', 'lat': 37.5665, 'lng': 126.9780, 'inflow': 45230, 'outflow': 52180},
        {'name': '경기도', 'lat': 37.4138, 'lng': 127.5183, 'inflow': 68420, 'outflow': 41230},
        {'name': '인천광역시', 'lat': 37.4563, 'lng': 126.7052, 'inflow': 18750, 'outflow': 15620},
        {'name': '부산광역시', 'lat': 35.1796, 'lng': 129.0756, 'inflow': 12340, 'outflow': 14560},
        {'name': '대구광역시', 'lat': 35.8714, 'lng': 128.6014, 'inflow': 8920, 'outflow': 10340},
        {'name': '대전광역시', 'lat': 36.3504, 'lng': 127.3845, 'inflow': 7850, 'outflow': 8120},
        {'name': '광주광역시', 'lat': 35.1595, 'lng': 126.8526, 'inflow': 6540, 'outflow': 7230},
        {'name': '울산광역시', 'lat': 35.5384, 'lng': 129.3114, 'inflow': 5230, 'outflow': 6180},
        {'name': '세종특별자치시', 'lat': 36.4800, 'lng': 127.2600, 'inflow': 8920, 'outflow': 3450},
        {'name': '강원특별자치도', 'lat': 37.8228, 'lng': 128.1555, 'inflow': 7650, 'outflow': 6890},
        {'name': '충청북도', 'lat': 36.6357, 'lng': 127.4912, 'inflow': 6780, 'outflow': 5920},
        {'name': '충청남도', 'lat': 36.5184, 'lng': 126.8000, 'inflow': 8340, 'outflow': 7120},
        {'name': '전북특별자치도', 'lat': 35.7175, 'lng': 127.1530, 'inflow': 4560, 'outflow': 5890},
        {'name': '전라남도', 'lat': 34.8679, 'lng': 126.9910, 'inflow': 4230, 'outflow': 5120},
        {'name': '경상북도', 'lat': 36.4919, 'lng': 128.8889, 'inflow': 6120, 'outflow': 7340},
        {'name': '경상남도', 'lat': 35.4606, 'lng': 128.2132, 'inflow': 7890, 'outflow': 8950},
        {'name': '제주특별자치도', 'lat': 33.4996, 'lng': 126.5312, 'inflow': 4520, 'outflow': 3280},
    ]

    # 연령대별 비율 (한국 인구이동 특성 반영)
    age_ratios = {
        '0-9': 0.08, '10-19': 0.09, '20-29': 0.22,
        '30-39': 0.21, '40-49': 0.15, '50-59': 0.12,
        '60-69': 0.08, '70-79': 0.03, '80+': 0.02,
    }

    # 연령 범위에 해당하는 비율 합산
    age_filter_ratio = 0
    for label, ratio in age_ratios.items():
        parts = label.replace('+', '-110').split('-')
        lo, hi = int(parts[0]), int(parts[1])
        # 요청 범위와 겹치는지 확인
        if lo <= age_to and hi >= age_from:
            # 부분 겹침 비율 대략 계산
            overlap_lo = max(lo, age_from)
            overlap_hi = min(hi, age_to)
            span = hi - lo + 1
            overlap = overlap_hi - overlap_lo + 1
            age_filter_ratio += ratio * (overlap / span)

    if age_filter_ratio == 0:
        age_filter_ratio = 1.0

    regions = []
    for r in base:
        inflow = round(r['inflow'] * age_filter_ratio)
        outflow = round(r['outflow'] * age_filter_ratio)
        net = inflow - outflow
        male_ratio = 0.48 + (0.04 * (hash(r['name']) % 10) / 10)
        regions.append({
            'name': r['name'], 'lat': r['lat'], 'lng': r['lng'],
            'inflow': inflow, 'outflow': outflow, 'net': net,
            'male_in': round(inflow * male_ratio),
            'female_in': round(inflow * (1 - male_ratio)),
            'male_out': round(outflow * male_ratio),
            'female_out': round(outflow * (1 - male_ratio)),
            'age_groups': {
                label: {
                    'inflow': round(r['inflow'] * ratio),
                    'outflow': round(r['outflow'] * ratio),
                }
                for label, ratio in age_ratios.items()
            },
        })

    return {
        'status': 'demo',
        'data': regions,
        'year': args.get('year', '2024'),
        'month': args.get('month', ''),
        'age_from': age_from,
        'age_to': age_to,
    }


def _demo_business_count(args):
    """업종별 사업체 수 데모 데이터"""
    industry = args.get('industry', '음식점')
    sido = args.get('sido', '')

    if sido:
        districts = _get_demo_districts(sido)
    else:
        districts = [
            {'name': '서울특별시', 'lat': 37.5665, 'lng': 126.9780, 'count': 128450},
            {'name': '경기도', 'lat': 37.4138, 'lng': 127.5183, 'count': 142300},
            {'name': '인천광역시', 'lat': 37.4563, 'lng': 126.7052, 'count': 35670},
            {'name': '부산광역시', 'lat': 35.1796, 'lng': 129.0756, 'count': 52340},
            {'name': '대구광역시', 'lat': 35.8714, 'lng': 128.6014, 'count': 34560},
            {'name': '대전광역시', 'lat': 36.3504, 'lng': 127.3845, 'count': 21890},
            {'name': '광주광역시', 'lat': 35.1595, 'lng': 126.8526, 'count': 19870},
            {'name': '울산광역시', 'lat': 35.5384, 'lng': 129.3114, 'count': 14230},
            {'name': '세종특별자치시', 'lat': 36.4800, 'lng': 127.2600, 'count': 4560},
            {'name': '강원특별자치도', 'lat': 37.8228, 'lng': 128.1555, 'count': 23450},
            {'name': '충청북도', 'lat': 36.6357, 'lng': 127.4912, 'count': 18920},
            {'name': '충청남도', 'lat': 36.5184, 'lng': 126.8000, 'count': 24560},
            {'name': '전북특별자치도', 'lat': 35.7175, 'lng': 127.1530, 'count': 22340},
            {'name': '전라남도', 'lat': 34.8679, 'lng': 126.9910, 'count': 21890},
            {'name': '경상북도', 'lat': 36.4919, 'lng': 128.8889, 'count': 31240},
            {'name': '경상남도', 'lat': 35.4606, 'lng': 128.2132, 'count': 38920},
            {'name': '제주특별자치도', 'lat': 33.4996, 'lng': 126.5312, 'count': 12340},
        ]

    return {
        'status': 'demo',
        'industry': industry,
        'data': districts,
        'total': sum(d['count'] for d in districts)
    }


def _get_demo_districts(sido):
    """시도별 구군 데모 데이터"""
    demo_districts = {
        '서울특별시': [
            {'name': '강남구', 'lat': 37.5172, 'lng': 127.0473, 'count': 12450},
            {'name': '서초구', 'lat': 37.4837, 'lng': 127.0324, 'count': 8920},
            {'name': '송파구', 'lat': 37.5145, 'lng': 127.1050, 'count': 9830},
            {'name': '강서구', 'lat': 37.5509, 'lng': 126.8495, 'count': 7650},
            {'name': '마포구', 'lat': 37.5663, 'lng': 126.9014, 'count': 8340},
            {'name': '영등포구', 'lat': 37.5264, 'lng': 126.8963, 'count': 7890},
            {'name': '종로구', 'lat': 37.5735, 'lng': 126.9790, 'count': 9120},
            {'name': '중구', 'lat': 37.5641, 'lng': 126.9979, 'count': 10230},
            {'name': '용산구', 'lat': 37.5326, 'lng': 126.9908, 'count': 5430},
            {'name': '성동구', 'lat': 37.5634, 'lng': 127.0369, 'count': 4560},
            {'name': '광진구', 'lat': 37.5384, 'lng': 127.0822, 'count': 5120},
            {'name': '동대문구', 'lat': 37.5744, 'lng': 127.0396, 'count': 6230},
            {'name': '중랑구', 'lat': 37.6063, 'lng': 127.0928, 'count': 4890},
            {'name': '성북구', 'lat': 37.5894, 'lng': 127.0167, 'count': 5340},
            {'name': '강북구', 'lat': 37.6396, 'lng': 127.0257, 'count': 3890},
            {'name': '도봉구', 'lat': 37.6688, 'lng': 127.0471, 'count': 3230},
            {'name': '노원구', 'lat': 37.6542, 'lng': 127.0568, 'count': 5670},
            {'name': '은평구', 'lat': 37.6027, 'lng': 126.9291, 'count': 4890},
            {'name': '서대문구', 'lat': 37.5791, 'lng': 126.9368, 'count': 4560},
            {'name': '양천구', 'lat': 37.5170, 'lng': 126.8664, 'count': 4230},
            {'name': '구로구', 'lat': 37.4954, 'lng': 126.8874, 'count': 5120},
            {'name': '금천구', 'lat': 37.4568, 'lng': 126.8956, 'count': 3450},
            {'name': '동작구', 'lat': 37.5124, 'lng': 126.9392, 'count': 4670},
            {'name': '관악구', 'lat': 37.4784, 'lng': 126.9516, 'count': 6780},
            {'name': '강동구', 'lat': 37.5301, 'lng': 127.1238, 'count': 5120},
        ],
        '부산광역시': [
            {'name': '해운대구', 'lat': 35.1631, 'lng': 129.1635, 'count': 8920},
            {'name': '부산진구', 'lat': 35.1629, 'lng': 129.0532, 'count': 6780},
            {'name': '동래구', 'lat': 35.1959, 'lng': 129.0858, 'count': 4560},
            {'name': '남구', 'lat': 35.1368, 'lng': 129.0843, 'count': 5230},
            {'name': '북구', 'lat': 35.1974, 'lng': 129.0294, 'count': 4120},
            {'name': '사하구', 'lat': 35.1046, 'lng': 128.9748, 'count': 3890},
            {'name': '금정구', 'lat': 35.2428, 'lng': 129.0918, 'count': 3450},
            {'name': '연제구', 'lat': 35.1760, 'lng': 129.0799, 'count': 3230},
            {'name': '수영구', 'lat': 35.1454, 'lng': 129.1130, 'count': 3120},
            {'name': '사상구', 'lat': 35.1526, 'lng': 128.9908, 'count': 3670},
            {'name': '중구', 'lat': 35.1060, 'lng': 129.0325, 'count': 4890},
            {'name': '서구', 'lat': 35.0977, 'lng': 129.0241, 'count': 2340},
        ],
    }
    return demo_districts.get(sido, [
        {'name': f'{sido} 중심', 'lat': 36.5, 'lng': 127.5, 'count': 5000}
    ])


def _demo_store_list(args):
    """상가 목록 데모 데이터"""
    industry = args.get('industry', '음식점')
    return {
        'status': 'demo',
        'data': [
            {'name': f'{industry} A점', 'lat': 37.5665 + 0.001, 'lng': 126.978 + 0.001,
             'address': '서울 중구 명동길 1', 'industry': industry, 'type': '일반'},
            {'name': f'{industry} B점', 'lat': 37.5665 - 0.002, 'lng': 126.978 + 0.003,
             'address': '서울 중구 명동길 2', 'industry': industry, 'type': '일반'},
            {'name': f'{industry} C점', 'lat': 37.5665 + 0.003, 'lng': 126.978 - 0.002,
             'address': '서울 중구 을지로 3', 'industry': industry, 'type': '프랜차이즈'},
        ],
        'totalCount': 3
    }


def _demo_population_density(args):
    """인구밀도 데모 데이터"""
    return {
        'status': 'demo',
        'data': [
            {'name': '서울특별시', 'lat': 37.5665, 'lng': 126.9780, 'population': 9428372, 'area': 605.2, 'density': 15579},
            {'name': '경기도', 'lat': 37.4138, 'lng': 127.5183, 'population': 13607049, 'area': 10183.5, 'density': 1336},
            {'name': '인천광역시', 'lat': 37.4563, 'lng': 126.7052, 'population': 2948375, 'area': 1063.3, 'density': 2773},
            {'name': '부산광역시', 'lat': 35.1796, 'lng': 129.0756, 'population': 3350380, 'area': 770.1, 'density': 4351},
            {'name': '대구광역시', 'lat': 35.8714, 'lng': 128.6014, 'population': 2385412, 'area': 883.5, 'density': 2700},
            {'name': '대전광역시', 'lat': 36.3504, 'lng': 127.3845, 'population': 1452251, 'area': 539.6, 'density': 2691},
            {'name': '광주광역시', 'lat': 35.1595, 'lng': 126.8526, 'population': 1441970, 'area': 501.1, 'density': 2878},
            {'name': '울산광역시', 'lat': 35.5384, 'lng': 129.3114, 'population': 1121592, 'area': 1062.0, 'density': 1056},
            {'name': '세종특별자치시', 'lat': 36.4800, 'lng': 127.2600, 'population': 371895, 'area': 465.2, 'density': 799},
            {'name': '강원특별자치도', 'lat': 37.8228, 'lng': 128.1555, 'population': 1538492, 'area': 16873.5, 'density': 91},
            {'name': '충청북도', 'lat': 36.6357, 'lng': 127.4912, 'population': 1597179, 'area': 7407.0, 'density': 216},
            {'name': '충청남도', 'lat': 36.5184, 'lng': 126.8000, 'population': 2119257, 'area': 8226.0, 'density': 258},
            {'name': '전북특별자치도', 'lat': 35.7175, 'lng': 127.1530, 'population': 1786855, 'area': 8069.0, 'density': 221},
            {'name': '전라남도', 'lat': 34.8679, 'lng': 126.9910, 'population': 1832803, 'area': 12344.0, 'density': 148},
            {'name': '경상북도', 'lat': 36.4919, 'lng': 128.8889, 'population': 2626609, 'area': 19033.0, 'density': 138},
            {'name': '경상남도', 'lat': 35.4606, 'lng': 128.2132, 'population': 3314183, 'area': 10540.0, 'density': 314},
            {'name': '제주특별자치도', 'lat': 33.4996, 'lng': 126.5312, 'population': 674635, 'area': 1850.0, 'density': 365},
        ]
    }


if __name__ == '__main__':
    app.run(debug=True, host='0.0.0.0', port=5000)
