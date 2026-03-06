/**
 * 시장조사 분석 도구 - 메인 JavaScript
 */

// ============================================================
// 전역 상태
// ============================================================
const state = {
    map: null,
    markers: null,        // MarkerClusterGroup
    circleMarkers: [],    // circle markers for heatmap-style
    regions: {},
    industries: {},
    selectedIndustries: [],
    currentData: null,
    charts: { bar: null, pie: null, line: null },
};

// ============================================================
// 초기화
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
    initMap();
    await loadStaticData();
    bindEvents();
    showToast('시장조사 분석 도구가 준비되었습니다.', 'info');
    // 기본 데이터 로드
    performSearch();
});

function initMap() {
    state.map = L.map('map', {
        center: [36.5, 127.8],
        zoom: 7,
        zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
    }).addTo(state.map);

    state.markers = L.markerClusterGroup({
        maxClusterRadius: 50,
        spiderfyOnMaxZoom: true,
        showCoverageOnHover: false,
    });
    state.map.addLayer(state.markers);
}

async function loadStaticData() {
    try {
        const [regionsRes, industriesRes] = await Promise.all([
            fetch('/api/regions'),
            fetch('/api/industries'),
        ]);
        state.regions = await regionsRes.json();
        state.industries = await industriesRes.json();

        populateSidoSelect();
        populateIndustryCategories();
    } catch (e) {
        showToast('기초 데이터 로드 실패', 'error');
    }
}

// ============================================================
// 지역 선택 UI
// ============================================================
function populateSidoSelect() {
    const select = document.getElementById('sidoSelect');
    (state.regions.sido || []).forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.name;
        opt.textContent = r.name;
        opt.dataset.code = r.code;
        opt.dataset.lat = r.lat;
        opt.dataset.lng = r.lng;
        select.appendChild(opt);
    });
}

function populateSigunguSelect(sidoCode) {
    const select = document.getElementById('sigunguSelect');
    select.innerHTML = '<option value="">-- 시/군/구 선택 --</option>';

    const districts = (state.regions.sigungu || {})[sidoCode] || [];
    if (districts.length === 0) {
        select.disabled = true;
        return;
    }

    // "전체" 옵션 추가 - 선택 시 해당 시도 내 모든 시군구 데이터 조회
    const allOpt = document.createElement('option');
    allOpt.value = '전체';
    allOpt.textContent = '전체 (모든 시/군/구)';
    select.appendChild(allOpt);

    districts.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d.name;
        opt.textContent = d.name;
        opt.dataset.code = d.code;
        opt.dataset.lat = d.lat;
        opt.dataset.lng = d.lng;
        select.appendChild(opt);
    });
    select.disabled = false;
}

// ============================================================
// 업종 검색 UI
// ============================================================
function populateIndustryCategories() {
    const container = document.getElementById('industryCategories');
    (state.industries.categories || []).forEach(cat => {
        const btn = document.createElement('button');
        btn.className = 'cat-btn';
        btn.textContent = cat.name;
        btn.addEventListener('click', () => {
            document.getElementById('industryInput').value = cat.items[0]?.keywords[0] || cat.name;
            searchIndustry(cat.items[0]?.keywords[0] || cat.name);
        });
        container.appendChild(btn);
    });
}

let searchTimeout = null;
function onIndustryInput(e) {
    const query = e.target.value.trim();
    if (searchTimeout) clearTimeout(searchTimeout);
    if (!query) {
        document.getElementById('industryResults').classList.add('hidden');
        return;
    }
    searchTimeout = setTimeout(() => searchIndustry(query), 200);
}

async function searchIndustry(query) {
    try {
        const res = await fetch(`/api/industries/search?q=${encodeURIComponent(query)}`);
        const results = await res.json();
        renderIndustryResults(results);
    } catch (e) {
        showToast('업종 검색 실패', 'error');
    }
}

function renderIndustryResults(results) {
    const container = document.getElementById('industryResults');
    container.innerHTML = '';

    if (results.length === 0) {
        container.innerHTML = '<div class="search-result-item" style="color:var(--gray-400)">검색 결과 없음</div>';
        container.classList.remove('hidden');
        return;
    }

    results.forEach(item => {
        const div = document.createElement('div');
        div.className = 'search-result-item';
        div.innerHTML = `
            <div>
                <strong>${item.name}</strong>
                <span class="category">${item.category}</span>
            </div>
            <span class="match-badge ${item.match_type}">${item.match_type === 'exact' ? '정확' : '유사'}</span>
        `;
        div.addEventListener('click', () => selectIndustry(item));
        container.appendChild(div);
    });

    container.classList.remove('hidden');
}

function selectIndustry(item) {
    if (state.selectedIndustries.find(i => i.code === item.code)) return;
    state.selectedIndustries.push(item);
    renderSelectedIndustries();
    document.getElementById('industryResults').classList.add('hidden');
    document.getElementById('industryInput').value = '';
}

function renderSelectedIndustries() {
    const container = document.getElementById('selectedIndustries');
    container.innerHTML = '';
    state.selectedIndustries.forEach((item, idx) => {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.innerHTML = `${item.name} <span class="remove" data-idx="${idx}">&times;</span>`;
        tag.querySelector('.remove').addEventListener('click', (e) => {
            e.stopPropagation();
            state.selectedIndustries.splice(idx, 1);
            renderSelectedIndustries();
        });
        container.appendChild(tag);
    });
}

// ============================================================
// 이벤트 바인딩
// ============================================================
function bindEvents() {
    // 시도 선택
    document.getElementById('sidoSelect').addEventListener('change', (e) => {
        const selected = e.target.selectedOptions[0];
        const code = selected?.dataset?.code || '';
        populateSigunguSelect(code);
        if (selected?.dataset?.lat) {
            state.map.setView([parseFloat(selected.dataset.lat), parseFloat(selected.dataset.lng)], 10);
        }
    });

    // 시군구 선택
    document.getElementById('sigunguSelect').addEventListener('change', (e) => {
        const selected = e.target.selectedOptions[0];
        if (e.target.value === '전체') {
            // "전체" 선택 시 시도 레벨 줌
            const sidoSelect = document.getElementById('sidoSelect');
            const sidoOpt = sidoSelect.selectedOptions[0];
            if (sidoOpt?.dataset?.lat) {
                state.map.setView([parseFloat(sidoOpt.dataset.lat), parseFloat(sidoOpt.dataset.lng)], 10);
            }
        } else if (selected?.dataset?.lat) {
            state.map.setView([parseFloat(selected.dataset.lat), parseFloat(selected.dataset.lng)], 13);
        }
    });

    // 업종 검색
    document.getElementById('industryInput').addEventListener('input', onIndustryInput);
    document.getElementById('industryInput').addEventListener('focus', (e) => {
        if (e.target.value.trim()) searchIndustry(e.target.value.trim());
    });
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.industry-search')) {
            document.getElementById('industryResults').classList.add('hidden');
        }
    });

    // 패널 토글
    document.getElementById('panelToggle').addEventListener('click', () => {
        document.getElementById('filterPanel').classList.toggle('collapsed');
        setTimeout(() => state.map.invalidateSize(), 350);
    });

    // 분석 유형 변경 시 관련 UI 표시/숨김
    document.querySelectorAll('input[name="analysis"]').forEach(radio => {
        radio.addEventListener('change', onAnalysisTypeChange);
    });
    onAnalysisTypeChange(); // 초기 상태 설정

    // 기간 비교 체크박스
    document.getElementById('comparePeriod').addEventListener('change', (e) => {
        document.getElementById('compareFields').classList.toggle('hidden', !e.target.checked);
    });

    // 연령대 프리셋 버튼
    document.querySelectorAll('#agePresets .cat-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#agePresets .cat-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById('ageFrom').value = btn.dataset.from;
            document.getElementById('ageTo').value = btn.dataset.to;
        });
    });

    // 연령 직접 입력 시 프리셋 active 해제
    ['ageFrom', 'ageTo'].forEach(id => {
        document.getElementById(id).addEventListener('input', () => {
            document.querySelectorAll('#agePresets .cat-btn').forEach(b => b.classList.remove('active'));
        });
    });

    // 검색 버튼
    document.getElementById('btnSearch').addEventListener('click', performSearch);

    // 초기화 버튼
    document.getElementById('btnReset').addEventListener('click', resetFilters);

    // Enter 키로 검색
    document.getElementById('industryInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') performSearch();
    });
    document.getElementById('dongInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') performSearch();
    });
}

function onAnalysisTypeChange() {
    const selected = document.querySelector('input[name="analysis"]:checked')?.value;
    // 인구이동일 때만 기간 비교 패널 표시
    document.getElementById('periodCompare').classList.toggle('hidden', selected !== 'population_move');
}

// ============================================================
// 검색 실행
// ============================================================
async function performSearch() {
    const selectedType = document.querySelector('input[name="analysis"]:checked')?.value;

    if (!selectedType) {
        showToast('분석 유형을 선택하세요.', 'warning');
        return;
    }

    const analysisTypes = [selectedType];
    const sido = document.getElementById('sidoSelect').value;
    const sigungu = document.getElementById('sigunguSelect').value;
    const dong = document.getElementById('dongInput').value.trim();
    const year = document.getElementById('yearSelect').value;
    const month = document.getElementById('monthSelect').value;
    const industry = state.selectedIndustries.length > 0
        ? state.selectedIndustries[0].name
        : document.getElementById('industryInput').value.trim() || '음식점';

    // 연령대 필터
    const ageFrom = document.getElementById('ageFrom')?.value || '0';
    const ageTo = document.getElementById('ageTo')?.value || '110';

    // 기간 비교 옵션
    const doCompare = selectedType === 'population_move'
        && document.getElementById('comparePeriod').checked;
    const compareYear = document.getElementById('compareYearSelect')?.value || '';
    const compareMonth = document.getElementById('compareMonthSelect')?.value || '';

    showLoading(true);
    clearMap();

    const results = {};

    try {
        const fetches = [];

        if (selectedType === 'population_move') {
            const ageParams = `&age_from=${ageFrom}&age_to=${ageTo}`;
            fetches.push(
                fetch(`/api/population/movement?sido=${encodeURIComponent(sido)}&year=${year}&month=${month}${ageParams}`)
                    .then(r => r.json())
                    .then(d => { results.population_move = d; })
            );
            // 기간 비교 데이터
            if (doCompare) {
                fetches.push(
                    fetch(`/api/population/movement?sido=${encodeURIComponent(sido)}&year=${compareYear}&month=${compareMonth}${ageParams}`)
                        .then(r => r.json())
                        .then(d => { results.population_move_compare = d; })
                );
            }
        }

        if (selectedType === 'business_count') {
            fetches.push(
                fetch(`/api/business/count?industry=${encodeURIComponent(industry)}&sido=${encodeURIComponent(sido)}&sigungu=${encodeURIComponent(sigungu)}&dong=${encodeURIComponent(dong)}`)
                    .then(r => r.json())
                    .then(d => { results.business_count = d; })
            );
        }

        if (selectedType === 'population_density') {
            fetches.push(
                fetch(`/api/population/density?sido=${encodeURIComponent(sido)}&sigungu=${encodeURIComponent(sigungu)}`)
                    .then(r => r.json())
                    .then(d => { results.population_density = d; })
            );
        }

        if (selectedType === 'store_list') {
            fetches.push(
                fetch(`/api/store/list?industry=${encodeURIComponent(industry)}&sido=${encodeURIComponent(sido)}&sigungu=${encodeURIComponent(sigungu)}&dong=${encodeURIComponent(dong)}`)
                    .then(r => r.json())
                    .then(d => { results.store_list = d; })
            );
        }

        await Promise.all(fetches);

        state.currentData = results;
        renderResults(results, analysisTypes, industry);

        const isDemo = Object.values(results).some(r => r?.status === 'demo');
        if (isDemo) {
            showToast('데모 데이터가 표시됩니다. .env에 API 키를 설정하면 실제 데이터를 사용합니다.', 'info');
        }

    } catch (e) {
        showToast('데이터 조회 중 오류가 발생했습니다.', 'error');
    } finally {
        showLoading(false);
    }
}

// ============================================================
// 결과 렌더링
// ============================================================
function renderResults(results, analysisTypes, industry) {
    const allData = [];

    if (results.population_move) {
        renderPopulationMoveOnMap(results.population_move.data || []);
        const ageLabel = _getAgeLabel(results.population_move.age_from, results.population_move.age_to);
        allData.push({
            type: 'population_move',
            data: results.population_move.data || [],
            year: results.population_move.year,
            month: results.population_move.month,
            ageLabel: ageLabel,
            compareData: results.population_move_compare?.data || null,
            compareYear: results.population_move_compare?.year || null,
        });
    }

    if (results.business_count) {
        renderBusinessCountOnMap(results.business_count.data || [], industry);
        allData.push({ type: 'business_count', data: results.business_count.data || [], industry });
    }

    if (results.population_density) {
        renderPopulationDensityOnMap(results.population_density.data || []);
        allData.push({ type: 'population_density', data: results.population_density.data || [] });
    }

    if (results.store_list) {
        renderStoreListOnMap(results.store_list.data || []);
        allData.push({ type: 'store_list', data: results.store_list.data || [] });
    }

    // 대시보드 업데이트
    updateDashboard(allData, analysisTypes);
    updateLegend(analysisTypes);
}

// ============================================================
// 지도 렌더링
// ============================================================
function clearMap() {
    state.markers.clearLayers();
    state.circleMarkers.forEach(m => state.map.removeLayer(m));
    state.circleMarkers = [];
}

function renderPopulationMoveOnMap(data) {
    data.forEach(item => {
        const net = item.net || (item.inflow - item.outflow);
        const absNet = Math.abs(net);
        const radius = Math.max(15, Math.min(50, absNet / 500));
        const color = net >= 0 ? '#16a34a' : '#dc2626';
        const opacity = Math.min(0.8, 0.3 + absNet / 30000);

        const circle = L.circleMarker([item.lat, item.lng], {
            radius: radius,
            fillColor: color,
            color: color,
            weight: 2,
            opacity: 0.9,
            fillOpacity: opacity,
        }).addTo(state.map);

        const maleIn = item.male_in || Math.round(item.inflow * 0.49);
        const femaleIn = item.female_in || Math.round(item.inflow * 0.51);
        circle.bindPopup(`
            <div style="min-width:200px">
                <h3 style="margin:0 0 8px;font-size:14px">${item.name}</h3>
                <table style="font-size:12px;width:100%">
                    <tr><td>전입</td><td style="text-align:right;color:#16a34a;font-weight:600">${formatNumber(item.inflow)}명</td></tr>
                    <tr style="font-size:11px;color:#888"><td>&nbsp;&nbsp;남/여</td><td style="text-align:right">${formatNumber(maleIn)} / ${formatNumber(femaleIn)}</td></tr>
                    <tr><td>전출</td><td style="text-align:right;color:#dc2626;font-weight:600">${formatNumber(item.outflow)}명</td></tr>
                    <tr style="border-top:1px solid #eee"><td><strong>순이동</strong></td><td style="text-align:right;color:${net >= 0 ? '#16a34a' : '#dc2626'};font-weight:700">${net >= 0 ? '+' : ''}${formatNumber(net)}명</td></tr>
                </table>
            </div>
        `);

        circle.bindTooltip(item.name, {
            permanent: false,
            direction: 'top',
            className: 'circle-marker-label'
        });

        state.circleMarkers.push(circle);
    });
}

function renderBusinessCountOnMap(data, industry) {
    const maxCount = Math.max(...data.map(d => d.count), 1);

    data.forEach(item => {
        const ratio = item.count / maxCount;
        const radius = Math.max(12, ratio * 45);
        const color = getHeatColor(ratio);

        const circle = L.circleMarker([item.lat, item.lng], {
            radius: radius,
            fillColor: color,
            color: '#fff',
            weight: 2,
            fillOpacity: 0.7,
        }).addTo(state.map);

        circle.bindPopup(`
            <div style="min-width:160px">
                <h3 style="margin:0 0 8px;font-size:14px">${item.name}</h3>
                <p style="font-size:12px;color:#666">업종: ${industry}</p>
                <p style="font-size:18px;font-weight:700;color:var(--primary);margin:4px 0">${formatNumber(item.count)}개</p>
            </div>
        `);

        circle.bindTooltip(`${item.name}: ${formatNumber(item.count)}개`, {
            permanent: false,
            direction: 'top',
            className: 'circle-marker-label'
        });

        state.circleMarkers.push(circle);
    });
}

function renderPopulationDensityOnMap(data) {
    const maxDensity = Math.max(...data.map(d => d.density || 0), 1);

    data.forEach(item => {
        if (!item.density) return;
        const ratio = item.density / maxDensity;
        const radius = Math.max(10, ratio * 40);
        const color = getDensityColor(ratio);

        const circle = L.circleMarker([item.lat, item.lng], {
            radius: radius,
            fillColor: color,
            color: color,
            weight: 1,
            fillOpacity: 0.5,
        }).addTo(state.map);

        circle.bindPopup(`
            <div style="min-width:180px">
                <h3 style="margin:0 0 8px;font-size:14px">${item.name}</h3>
                <table style="font-size:12px;width:100%">
                    <tr><td>인구</td><td style="text-align:right;font-weight:600">${formatNumber(item.population)}명</td></tr>
                    <tr><td>면적</td><td style="text-align:right">${formatNumber(item.area)}km&sup2;</td></tr>
                    <tr><td>인구밀도</td><td style="text-align:right;font-weight:700;color:#7c3aed">${formatNumber(item.density)}명/km&sup2;</td></tr>
                </table>
            </div>
        `);

        state.circleMarkers.push(circle);
    });
}

function renderStoreListOnMap(data) {
    data.forEach(item => {
        const marker = L.marker([item.lat, item.lng]);
        marker.bindPopup(`
            <div style="min-width:160px">
                <h3 style="margin:0 0 6px;font-size:13px">${item.name}</h3>
                <p style="font-size:11px;color:#666">${item.address || ''}</p>
                <p style="font-size:11px;color:#999">${item.industry || ''} / ${item.type || ''}</p>
            </div>
        `);
        state.markers.addLayer(marker);
    });
}

// ============================================================
// 대시보드 업데이트
// ============================================================
function updateDashboard(allData, analysisTypes) {
    // 우선순위: population_move > business_count > population_density > store_list
    const primaryData = allData[0];
    if (!primaryData) return;

    updateSummary(primaryData);
    updateCharts(primaryData);
    updateStats(primaryData);
    updateTable(allData);
}

function updateSummary(primaryData) {
    const container = document.getElementById('dashboardSummary');
    const data = primaryData.data;
    const type = primaryData.type;

    let html = '';
    if (type === 'population_move') {
        const totalIn = data.reduce((s, d) => s + (d.inflow || 0), 0);
        const totalOut = data.reduce((s, d) => s + (d.outflow || 0), 0);
        const yearInfo = primaryData.year ? `${primaryData.year}년` : '';
        const monthInfo = primaryData.month ? `${parseInt(primaryData.month)}월` : '';
        const ageInfo = primaryData.ageLabel ? ` [${primaryData.ageLabel}]` : '';
        const periodLabel = [yearInfo, monthInfo].filter(Boolean).join(' ');
        html = `
            <div class="summary-item"><span class="summary-dot" style="background:#16a34a"></span>총 전입 (${periodLabel}${ageInfo}): ${formatNumber(totalIn)}명</div>
            <div class="summary-item"><span class="summary-dot" style="background:#dc2626"></span>총 전출: ${formatNumber(totalOut)}명</div>
            <div class="summary-item"><span class="summary-dot" style="background:#2563eb"></span>지역 수: ${data.length}</div>
        `;
        if (primaryData.compareData) {
            const cIn = primaryData.compareData.reduce((s, d) => s + (d.inflow || 0), 0);
            const diff = totalIn - cIn;
            html += `<div class="summary-item"><span class="summary-dot" style="background:#f59e0b"></span>전입 변화: <span style="color:${diff >= 0 ? '#16a34a' : '#dc2626'}">${diff >= 0 ? '+' : ''}${formatNumber(diff)}명</span></div>`;
        }
    } else if (type === 'business_count') {
        const total = data.reduce((s, d) => s + (d.count || 0), 0);
        html = `
            <div class="summary-item"><span class="summary-dot" style="background:#2563eb"></span>업종: ${primaryData.industry || '-'}</div>
            <div class="summary-item"><span class="summary-dot" style="background:#16a34a"></span>총 사업체: ${formatNumber(total)}개</div>
            <div class="summary-item"><span class="summary-dot" style="background:#f59e0b"></span>지역 수: ${data.length}</div>
        `;
    } else if (type === 'population_density') {
        const totalPop = data.reduce((s, d) => s + (d.population || 0), 0);
        html = `
            <div class="summary-item"><span class="summary-dot" style="background:#7c3aed"></span>총 인구: ${formatNumber(totalPop)}명</div>
            <div class="summary-item"><span class="summary-dot" style="background:#2563eb"></span>지역 수: ${data.length}</div>
        `;
    }
    container.innerHTML = html;
}

function updateCharts(primaryData) {
    const data = primaryData.data;
    const type = primaryData.type;

    // Destroy existing charts
    Object.keys(state.charts).forEach(key => {
        if (state.charts[key]) {
            state.charts[key].destroy();
            state.charts[key] = null;
        }
    });

    const topN = data.slice(0, 10);

    if (type === 'population_move') {
        const compareData = primaryData.compareData;
        const yearLabel = primaryData.year || '';
        const compareYearLabel = primaryData.compareYear || '';

        // Bar chart: 전입/전출 (+ 비교 기간)
        const barDatasets = [
            { label: `전입 ${yearLabel}`, data: topN.map(d => d.inflow), backgroundColor: 'rgba(22,163,74,0.7)' },
            { label: `전출 ${yearLabel}`, data: topN.map(d => d.outflow), backgroundColor: 'rgba(220,38,38,0.7)' },
        ];
        if (compareData) {
            barDatasets.push(
                { label: `전입 ${compareYearLabel}`, data: topN.map(d => {
                    const c = compareData.find(cd => cd.name === d.name);
                    return c ? c.inflow : 0;
                }), backgroundColor: 'rgba(22,163,74,0.35)', borderColor: 'rgba(22,163,74,0.7)', borderWidth: 1, borderDash: [3,3] },
                { label: `전출 ${compareYearLabel}`, data: topN.map(d => {
                    const c = compareData.find(cd => cd.name === d.name);
                    return c ? c.outflow : 0;
                }), backgroundColor: 'rgba(220,38,38,0.35)', borderColor: 'rgba(220,38,38,0.7)', borderWidth: 1, borderDash: [3,3] },
            );
        }
        state.charts.bar = new Chart(document.getElementById('chartBar'), {
            type: 'bar',
            data: { labels: topN.map(d => shortenName(d.name)), datasets: barDatasets },
            options: chartOptions('명'),
        });

        // Pie chart: 순이동 비율
        const positiveRegions = data.filter(d => (d.net || d.inflow - d.outflow) > 0);
        const negativeRegions = data.filter(d => (d.net || d.inflow - d.outflow) <= 0);
        state.charts.pie = new Chart(document.getElementById('chartPie'), {
            type: 'doughnut',
            data: {
                labels: ['순유입 지역', '순유출 지역'],
                datasets: [{
                    data: [positiveRegions.length, negativeRegions.length],
                    backgroundColor: ['rgba(22,163,74,0.7)', 'rgba(220,38,38,0.7)'],
                }],
            },
            options: { responsive: true, maintainAspectRatio: false },
        });

        // Line chart: 순이동 비교
        const sorted = [...data].sort((a, b) => (b.net || b.inflow - b.outflow) - (a.net || a.inflow - a.outflow));
        const lineDatasets = [{
            label: `순이동 ${yearLabel}`,
            data: sorted.map(d => d.net || d.inflow - d.outflow),
            backgroundColor: sorted.map(d => (d.net || d.inflow - d.outflow) >= 0 ? 'rgba(22,163,74,0.7)' : 'rgba(220,38,38,0.7)'),
        }];
        if (compareData) {
            lineDatasets.push({
                label: `순이동 ${compareYearLabel}`,
                data: sorted.map(d => {
                    const c = compareData.find(cd => cd.name === d.name);
                    return c ? (c.net || c.inflow - c.outflow) : 0;
                }),
                backgroundColor: 'rgba(37,99,235,0.4)',
            });
        }
        state.charts.line = new Chart(document.getElementById('chartLine'), {
            type: 'bar',
            data: { labels: sorted.map(d => shortenName(d.name)), datasets: lineDatasets },
            options: chartOptions('명'),
        });

    } else if (type === 'business_count') {
        const sorted = [...data].sort((a, b) => b.count - a.count);
        const topSorted = sorted.slice(0, 10);

        state.charts.bar = new Chart(document.getElementById('chartBar'), {
            type: 'bar',
            data: {
                labels: topSorted.map(d => shortenName(d.name)),
                datasets: [{
                    label: '사업체 수',
                    data: topSorted.map(d => d.count),
                    backgroundColor: topSorted.map((_, i) => `hsla(${210 + i * 15}, 70%, 55%, 0.7)`),
                }],
            },
            options: chartOptions('개'),
        });

        // Pie: 상위 5 + 기타
        const top5 = sorted.slice(0, 5);
        const rest = sorted.slice(5);
        const restTotal = rest.reduce((s, d) => s + d.count, 0);
        state.charts.pie = new Chart(document.getElementById('chartPie'), {
            type: 'doughnut',
            data: {
                labels: [...top5.map(d => shortenName(d.name)), '기타'],
                datasets: [{
                    data: [...top5.map(d => d.count), restTotal],
                    backgroundColor: ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#9ca3af'],
                }],
            },
            options: { responsive: true, maintainAspectRatio: false },
        });

        // Horizontal bar
        state.charts.line = new Chart(document.getElementById('chartLine'), {
            type: 'bar',
            data: {
                labels: sorted.map(d => shortenName(d.name)),
                datasets: [{
                    label: '사업체 수',
                    data: sorted.map(d => d.count),
                    backgroundColor: 'rgba(37,99,235,0.6)',
                }],
            },
            options: { ...chartOptions('개'), indexAxis: 'y' },
        });

    } else if (type === 'population_density') {
        const sorted = [...data].sort((a, b) => (b.density || 0) - (a.density || 0));
        const topSorted = sorted.slice(0, 10);

        state.charts.bar = new Chart(document.getElementById('chartBar'), {
            type: 'bar',
            data: {
                labels: topSorted.map(d => shortenName(d.name)),
                datasets: [{
                    label: '인구밀도 (명/km²)',
                    data: topSorted.map(d => d.density),
                    backgroundColor: 'rgba(124,58,237,0.6)',
                }],
            },
            options: chartOptions('명/km²'),
        });

        state.charts.pie = new Chart(document.getElementById('chartPie'), {
            type: 'doughnut',
            data: {
                labels: topSorted.slice(0, 6).map(d => shortenName(d.name)),
                datasets: [{
                    data: topSorted.slice(0, 6).map(d => d.population),
                    backgroundColor: ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#ec4899'],
                }],
            },
            options: { responsive: true, maintainAspectRatio: false },
        });

        state.charts.line = new Chart(document.getElementById('chartLine'), {
            type: 'bar',
            data: {
                labels: sorted.map(d => shortenName(d.name)),
                datasets: [
                    { label: '인구', data: sorted.map(d => d.population), backgroundColor: 'rgba(37,99,235,0.5)', yAxisID: 'y' },
                ],
            },
            options: chartOptions('명'),
        });
    }
}

function updateStats(primaryData) {
    const data = primaryData.data;
    const type = primaryData.type;
    const grid = document.getElementById('statsGrid');

    let stats = [];

    if (type === 'population_move') {
        const nets = data.map(d => d.net || d.inflow - d.outflow);
        const maxRegion = data[nets.indexOf(Math.max(...nets))];
        const minRegion = data[nets.indexOf(Math.min(...nets))];
        const totalIn = data.reduce((s, d) => s + d.inflow, 0);
        const totalOut = data.reduce((s, d) => s + d.outflow, 0);

        stats = [
            { label: '최대 유입 지역', value: maxRegion?.name || '-', cls: 'positive' },
            { label: '최대 유출 지역', value: minRegion?.name || '-', cls: 'negative' },
            { label: '평균 전입', value: formatNumber(Math.round(totalIn / data.length)) + '명', cls: '' },
            { label: '평균 전출', value: formatNumber(Math.round(totalOut / data.length)) + '명', cls: '' },
        ];
    } else if (type === 'business_count') {
        const sorted = [...data].sort((a, b) => b.count - a.count);
        const total = data.reduce((s, d) => s + d.count, 0);
        const avg = Math.round(total / data.length);

        stats = [
            { label: '1위 지역', value: sorted[0]?.name || '-', cls: 'positive' },
            { label: '1위 사업체 수', value: formatNumber(sorted[0]?.count || 0) + '개', cls: '' },
            { label: '전체 합계', value: formatNumber(total) + '개', cls: '' },
            { label: '지역 평균', value: formatNumber(avg) + '개', cls: '' },
        ];
    } else if (type === 'population_density') {
        const sorted = [...data].sort((a, b) => (b.density || 0) - (a.density || 0));
        const totalPop = data.reduce((s, d) => s + (d.population || 0), 0);

        stats = [
            { label: '최고 밀도 지역', value: sorted[0]?.name || '-', cls: 'positive' },
            { label: '최고 밀도', value: formatNumber(sorted[0]?.density || 0) + '명/km²', cls: '' },
            { label: '총 인구', value: formatNumber(totalPop) + '명', cls: '' },
            { label: '분석 지역 수', value: data.length + '개', cls: '' },
        ];
    }

    grid.innerHTML = stats.map(s => `
        <div class="stat-item">
            <div class="stat-value ${s.cls}">${s.value}</div>
            <div class="stat-label">${s.label}</div>
        </div>
    `).join('');
}

function updateTable(allData) {
    const thead = document.getElementById('tableHead');
    const tbody = document.getElementById('tableBody');

    // 첫 번째 데이터 기준으로 테이블 생성
    const primary = allData[0];
    if (!primary) return;

    const data = primary.data;
    const type = primary.type;

    let columns = [];
    let rows = [];

    if (type === 'population_move') {
        const compareData = primary.compareData;
        if (compareData) {
            columns = ['지역', `전입(${primary.year})`, `전출(${primary.year})`, `순이동(${primary.year})`, `순이동(${primary.compareYear})`, '변화'];
            rows = data.map(d => {
                const net = d.net || d.inflow - d.outflow;
                const cItem = compareData.find(cd => cd.name === d.name);
                const cNet = cItem ? (cItem.net || cItem.inflow - cItem.outflow) : 0;
                const diff = net - cNet;
                return [
                    d.name,
                    formatNumber(d.inflow),
                    formatNumber(d.outflow),
                    `<span style="color:${net >= 0 ? '#16a34a' : '#dc2626'};font-weight:600">${net >= 0 ? '+' : ''}${formatNumber(net)}</span>`,
                    `<span style="color:${cNet >= 0 ? '#16a34a' : '#dc2626'}">${cNet >= 0 ? '+' : ''}${formatNumber(cNet)}</span>`,
                    `<span style="color:${diff >= 0 ? '#16a34a' : '#dc2626'};font-weight:600">${diff >= 0 ? '+' : ''}${formatNumber(diff)}</span>`,
                ];
            });
        } else {
            columns = ['지역', '전입', '전출', '순이동'];
            rows = data.map(d => [
                d.name,
                formatNumber(d.inflow),
                formatNumber(d.outflow),
                `<span style="color:${(d.net || d.inflow - d.outflow) >= 0 ? '#16a34a' : '#dc2626'};font-weight:600">${(d.net || d.inflow - d.outflow) >= 0 ? '+' : ''}${formatNumber(d.net || d.inflow - d.outflow)}</span>`
            ]);
        }
    } else if (type === 'business_count') {
        columns = ['지역', '사업체 수', '비율'];
        const total = data.reduce((s, d) => s + d.count, 0);
        rows = [...data].sort((a, b) => b.count - a.count).map(d => [
            d.name,
            formatNumber(d.count) + '개',
            ((d.count / total) * 100).toFixed(1) + '%',
        ]);
    } else if (type === 'population_density') {
        columns = ['지역', '인구', '면적(km²)', '인구밀도(명/km²)'];
        rows = [...data].sort((a, b) => (b.density || 0) - (a.density || 0)).map(d => [
            d.name,
            formatNumber(d.population),
            formatNumber(d.area),
            formatNumber(d.density),
        ]);
    } else if (type === 'store_list') {
        columns = ['상호명', '주소', '업종', '유형'];
        rows = data.map(d => [d.name, d.address || '-', d.industry || '-', d.type || '-']);
    }

    thead.innerHTML = '<tr>' + columns.map(c => `<th>${c}</th>`).join('') + '</tr>';
    tbody.innerHTML = rows.map(r => '<tr>' + r.map(c => `<td>${c}</td>`).join('') + '</tr>').join('');
}

// ============================================================
// 범례 업데이트
// ============================================================
function updateLegend(analysisTypes) {
    const legend = document.getElementById('mapLegend');
    let html = '';

    if (analysisTypes.includes('population_move')) {
        html += `
            <div class="legend-item"><div class="legend-color" style="background:#16a34a"></div>순유입 (인구증가)</div>
            <div class="legend-item"><div class="legend-color" style="background:#dc2626"></div>순유출 (인구감소)</div>
        `;
    }
    if (analysisTypes.includes('business_count')) {
        html += `
            <div class="legend-item"><div class="legend-color" style="background:#fee2e2"></div>사업체 적음</div>
            <div class="legend-item"><div class="legend-color" style="background:#dc2626"></div>사업체 많음</div>
        `;
    }
    if (analysisTypes.includes('population_density')) {
        html += `
            <div class="legend-item"><div class="legend-color" style="background:#ede9fe"></div>저밀도</div>
            <div class="legend-item"><div class="legend-color" style="background:#7c3aed"></div>고밀도</div>
        `;
    }
    if (analysisTypes.includes('store_list')) {
        html += `<div class="legend-item"><div class="legend-color" style="background:#2563eb"></div>상가 위치</div>`;
    }

    legend.innerHTML = html || '<div class="legend-item">분석 유형을 선택하세요</div>';
}

// ============================================================
// 유틸리티
// ============================================================
function _getAgeLabel(from, to) {
    from = parseInt(from) || 0;
    to = parseInt(to) || 110;
    if (from === 0 && to >= 110) return '';
    if (from === to) return `만 ${from}세`;
    if (to >= 110) return `만 ${from}세 이상`;
    return `만 ${from}~${to}세`;
}

function formatNumber(n) {
    if (n === null || n === undefined) return '-';
    return Number(n).toLocaleString('ko-KR');
}

function shortenName(name) {
    return name.replace('특별시', '').replace('광역시', '').replace('특별자치시', '')
        .replace('특별자치도', '').replace('도', '');
}

function getHeatColor(ratio) {
    // 낮은값 = 노랑 -> 높은값 = 빨강
    const r = 255;
    const g = Math.round(255 * (1 - ratio * 0.8));
    const b = Math.round(100 * (1 - ratio));
    return `rgb(${r},${g},${b})`;
}

function getDensityColor(ratio) {
    // 보라 계열
    const r = Math.round(124 + (1 - ratio) * 100);
    const g = Math.round(58 * (1 - ratio * 0.5));
    const b = Math.round(237 - ratio * 50);
    return `rgb(${r},${g},${b})`;
}

function chartOptions(unit) {
    return {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: { display: true, position: 'top', labels: { font: { size: 11 } } },
            tooltip: {
                callbacks: {
                    label: (ctx) => `${ctx.dataset.label}: ${formatNumber(ctx.parsed.y || ctx.parsed.x)} ${unit}`,
                },
            },
        },
        scales: {
            y: { ticks: { font: { size: 10 }, callback: (v) => formatNumber(v) } },
            x: { ticks: { font: { size: 10 }, maxRotation: 45 } },
        },
    };
}

function showLoading(show) {
    document.getElementById('loadingOverlay').classList.toggle('hidden', !show);
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(100%)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

function resetFilters() {
    document.getElementById('sidoSelect').value = '';
    document.getElementById('sigunguSelect').innerHTML = '<option value="">-- 시/군/구 선택 --</option>';
    document.getElementById('sigunguSelect').disabled = true;
    document.getElementById('dongInput').value = '';
    document.getElementById('industryInput').value = '';
    state.selectedIndustries = [];
    renderSelectedIndustries();
    document.getElementById('yearSelect').value = '2024';
    document.getElementById('monthSelect').value = '';

    const firstRadio = document.querySelector('input[name="analysis"][value="population_move"]');
    if (firstRadio) firstRadio.checked = true;
    document.getElementById('comparePeriod').checked = false;
    document.getElementById('compareFields').classList.add('hidden');
    document.getElementById('ageFrom').value = '0';
    document.getElementById('ageTo').value = '110';
    document.querySelectorAll('#agePresets .cat-btn').forEach((b, i) => b.classList.toggle('active', i === 0));
    onAnalysisTypeChange();

    state.map.setView([36.5, 127.8], 7);
    clearMap();
    showToast('필터가 초기화되었습니다.', 'info');
}
