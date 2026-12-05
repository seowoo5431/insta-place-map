/* 땅콩 — 정적 프론트엔드 (프레임워크 없음)
   API: /api/places, /api/places/extract, /api/recommendations, /api/rankings, /api/meta
   화면: 지도 / 리스트 / 핫플 / 심기 + 장소 상세 바텀시트 */

(() => {
  'use strict';

  const CATEGORY_EMOJI = { 맛집: '🍽️', 카페: '☕', 술집: '🍷', 쇼핑: '🛍️', 숙소: '🛏️', 기타: '📍' };
  const FILTERS = [
    { key: 'all', label: '전체' },
    { key: 'status:before', label: '가고 싶은 곳' },
    { key: 'status:visited', label: '다녀온 곳' },
    { key: 'category:카페', label: '카페' },
    { key: 'category:맛집', label: '맛집' },
    { key: 'category:술집', label: '술집' },
    { key: 'tag:데이트', label: '데이트' },
    { key: 'tag:혼밥', label: '혼밥' },
  ];
  // 첫 사용 3컷 온보딩: 메인 홈(/)에서 한 번만 뜬다.
  const ONBOARDING_KEY = 'ttangkong.onboarding.v1';
  const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const SEOUL = [37.5563, 126.97];
  // 랭킹 화면의 지역 칩: 내가 저장한 동네 + 주요 상권
  const HOT_REGIONS = ['성수동', '을지로', '연남동', '익선동', '한남동', '홍대', '합정', '강남'];
  const PERIOD_LABELS = { week: '이번 주', month: '이번 달', all: '전체 기간' };

  const PLATFORM_LABELS = {
    instagram: '인스타그램',
    youtube: '유튜브',
    naver_blog: '네이버 블로그',
    kakao_map: '카카오맵',
    naver_map: '네이버 지도',
    tiktok: '틱톡',
    facebook: '페이스북',
    threads: '스레드',
    x: 'X',
    google_map: '구글 지도',
    web: '웹',
  };

  const state = {
    meta: null,
    places: [],
    allPlaces: [],
    view: 'map',
    filterKey: 'all',
    query: '',
    map: null,
    markerLayer: null,
    mapMode: 'pending',
    mapFitted: false,
    selectedId: null,
    draft: null,
    draftTags: new Set(),
    draftCoordSource: null,
    sheetEditing: false,
    sheetOriginal: null,
    miniOpen: false,
    loading: false,
    error: null,
    onboarding: { step: 0 },
    ranking: {
      period: 'all',
      region: null,
      category: null,
      items: [],
      loading: false,
      message: null,
      error: null,
    },
    share: {
      scope: 'all',
      title: '',
      result: null,
      shares: [],
    },
    nearby: {
      radius: 500,
      // 같은 위치에서 반경만 바꿔 다시 볼 수 있게 마지막 위치를 기억한다(서버로는 보내지 않는다).
      position: null,
      loading: false,
      items: [],
      matched: 0,
      message: null,
    },
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const els = {};

  // ------------------------------------------------------------------ utils
  const escapeHtml = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  const formatPrice = (price) => (price == null ? '' : `${Number(price).toLocaleString('ko-KR')}원`);
  const formatCoord = (lat, lng) =>
    lat == null || lng == null ? '좌표 없음' : `${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}`;

  function starsMarkup(rating) {
    if (!rating) return '<span class="stars"><span class="rating-none">평가 전</span></span>';
    let html = '<span class="stars">';
    for (let i = 1; i <= 5; i += 1) html += i <= rating ? '★' : '<span class="off">★</span>';
    return `${html}</span>`;
  }

  // 길찾기 링크(issue #13). 서버가 `route_links`를 주면 그대로 쓰고, 없으면 한국 지도 서비스의
  // 공개 형식으로 만든다. 웹은 앱 스킴 대신 웹 지도 주소를 연다.
  function routeLinksFor(place) {
    if (place.route_links) return place.route_links;
    if (place.lat == null || place.lng == null) return null;
    const name = encodeURIComponent(String(place.name || '').trim());
    return {
      kakao: { web: `https://map.kakao.com/link/to/${name},${place.lat},${place.lng}` },
      naver: { web: `https://map.naver.com/p/directions/-/${place.lng},${place.lat},${name},,/-/transit` },
    };
  }

  // 클릭 수는 익명 카운터로만 보낸다(실패해도 링크 이동은 막지 않는다).
  function trackOutbound(placeId, type) {
    if (!placeId || !type) return;
    api(`/api/places/${placeId}/outbound`, { method: 'POST', body: { type }, keepalive: true }).catch(() => undefined);
  }

  let toastTimer = null;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2400);
  }

  async function api(path, options = {}) {
    const config = { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } };
    if (config.body && typeof config.body !== 'string') config.body = JSON.stringify(config.body);
    let res;
    try {
      res = await fetch(path, config);
    } catch (err) {
      throw new Error('네트워크에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
    let data = null;
    try { data = await res.json(); } catch (err) { data = null; }
    if (!res.ok) {
      const message = (data && data.error && data.error.message) || `요청을 처리하지 못했어요 (${res.status})`;
      const error = new Error(message);
      error.code = data && data.error && data.error.code;
      throw error;
    }
    return data;
  }

  // ------------------------------------------------------------------ init
  document.addEventListener('DOMContentLoaded', init);

  async function init() {
    Object.assign(els, {
      views: $('#views'),
      mapWrap: $('.map-wrap'),
      filterChips: $('#filterChips'),
      listFilterChips: $('#listFilterChips'),
      mapSearchInput: $('#mapSearchInput'),
      btnShareOpen: $('#btnShareOpen'),
      btnClearSearch: $('#btnClearSearch'),
      miniSheet: $('#miniSheet'),
      miniList: $('#miniList'),
      miniTitle: $('#miniTitle'),
      miniToggle: $('#miniToggle'),
      miniMore: $('#miniMore'),
      onboarding: $('#onboarding'),
      onboardingDots: $('#onboardingDots'),
      onboardingPrev: $('#onboardingPrev'),
      onboardingNext: $('#onboardingNext'),
      onboardingSkip: $('#onboardingSkip'),
      cardList: $('#cardList'),
      listEmpty: $('#listEmpty'),
      listSkeleton: $('#listSkeleton'),
      listError: $('#listError'),
      listErrorText: $('#listErrorText'),
      listCount: $('#listCount'),
      listSortLabel: $('#listSortLabel'),
      searchInput: $('#searchInput'),
      placeCount: $('#placeCount'),
      mapCanvas: $('#map'),
      noCoordStrip: $('#noCoordStrip'),
      sheet: $('#sheet'),
      sheetBackdrop: $('#sheetBackdrop'),
      toast: $('#toast'),
      dialogBackdrop: $('#dialogBackdrop'),
      dialogTitle: $('#dialogTitle'),
      dialogBody: $('#dialogBody'),
      extractForm: $('#extractForm'),
      urlInput: $('#urlInput'),
      textInput: $('#textInput'),
      btnExtract: $('#btnExtract'),
      draftLoading: $('#draftLoading'),
      draftResult: $('#draftResult'),
      draftForm: $('#draftForm'),
      draftWarnings: $('#draftWarnings'),
      confidenceFill: $('#confidenceFill'),
      confidenceLabel: $('#confidenceLabel'),
      draftTitle: $('#draftTitle'),
      draftEyebrow: $('#draftEyebrow'),
      draftSourceBadge: $('#draftSourceBadge'),
      rankingPeriod: $('#rankingPeriod'),
      rankingCategoryChips: $('#rankingCategoryChips'),
      rankingRegionChips: $('#rankingRegionChips'),
      rankList: $('#rankList'),
      rankingError: $('#rankingError'),
      rankingErrorText: $('#rankingErrorText'),
      rankingEmpty: $('#rankingEmpty'),
      rankingCount: $('#rankingCount'),
      rankingPeriodLabel: $('#rankingPeriodLabel'),
    });

    bindEvents();
    renderFilterChips();
    renderRankingFilters();

    try {
      await refresh();
    } catch (err) {
      toast(err.message);
    }

    initMap();
    handleDeepLink();
    if (onboardingRequested()) openOnboarding();
  }

  function bindEvents() {
    $$('.tab').forEach((tab) => tab.addEventListener('click', () => switchView(tab.dataset.view)));

    const onFilterClick = (event) => {
      const chip = event.target.closest('.chip[data-key]');
      if (!chip) return;
      state.filterKey = chip.dataset.key;
      renderFilterChips();
      loadPlaces().catch((err) => toast(err.message));
    };
    els.filterChips.addEventListener('click', onFilterClick);
    if (els.listFilterChips) els.listFilterChips.addEventListener('click', onFilterClick);

    // 지도 위 미니 시트: 지도는 그대로 두고 목록만 펼친다.
    els.miniToggle.addEventListener('click', () => setMiniOpen(!state.miniOpen));
    els.miniMore.addEventListener('click', () => switchView('list'));
    $('#btnMood').addEventListener('click', openMoodSheet);
    $('#btnHelp').addEventListener('click', () => openOnboarding());
    els.onboardingNext.addEventListener('click', () => {
      if (state.onboarding.step >= 2) {
        closeOnboarding();
        return;
      }
      state.onboarding.step += 1;
      renderOnboardingStep();
    });
    els.onboardingPrev.addEventListener('click', () => {
      if (state.onboarding.step === 0) return;
      state.onboarding.step -= 1;
      renderOnboardingStep();
    });
    els.onboardingSkip.addEventListener('click', closeOnboarding);

    els.rankingPeriod.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-period]');
      if (!button || button.dataset.period === state.ranking.period) return;
      state.ranking.period = button.dataset.period;
      renderRankingPeriod();
      loadRankings().catch((err) => toast(err.message));
    });

    els.rankingCategoryChips.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      state.ranking.category = chip.dataset.category || null;
      renderRankingFilters();
      loadRankings().catch((err) => toast(err.message));
    });

    els.rankingRegionChips.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (!chip) return;
      state.ranking.region = chip.dataset.region || null;
      renderRankingFilters();
      loadRankings().catch((err) => toast(err.message));
    });

    els.rankList.addEventListener('click', (event) => {
      const button = event.target.closest('[data-save-key]');
      if (button) {
        saveRankingItem(button.dataset.saveKey, button);
        return;
      }
      const card = event.target.closest('.rank-card[data-place-id]');
      if (card) openDetail(card.dataset.placeId);
    });

    const rankingRetry = $('#rankingRetry');
    if (rankingRetry) rankingRetry.addEventListener('click', () => loadRankings());

    let searchTimer = null;
    const onSearchInput = (event) => {
      const value = event.target.value;
      els.searchInput.value = value;
      els.mapSearchInput.value = value;
      els.btnShareOpen.hidden = Boolean(value.trim());
      els.btnClearSearch.hidden = !value.trim();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.query = value.trim();
        loadPlaces().catch((err) => toast(err.message));
      }, 250);
    };
    els.searchInput.addEventListener('input', onSearchInput);
    els.mapSearchInput.addEventListener('input', onSearchInput);
    els.mapSearchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') event.target.blur();
    });
    els.btnClearSearch.addEventListener('click', () => {
      els.mapSearchInput.value = '';
      els.searchInput.value = '';
      els.btnShareOpen.hidden = false;
      els.btnClearSearch.hidden = true;
      state.query = '';
      loadPlaces().catch((err) => toast(err.message));
      els.mapSearchInput.focus();
    });

    $('#btnShareOpen').addEventListener('click', () => openShareSheet('all'));
    const shareFromList = $('#btnShareFromList');
    if (shareFromList) shareFromList.addEventListener('click', () => openShareSheet('filter'));

    // 내 주변 가볼 곳 (issue #12): 브라우저 위치 권한을 쓰고, 거절되면 안내만 한다.
    const nearbyList = $('#btnNearby');
    if (nearbyList) nearbyList.addEventListener('click', () => openNearbySheet());
    const nearbyMap = $('#btnNearbyMap');
    if (nearbyMap) nearbyMap.addEventListener('click', () => openNearbySheet());

    document.addEventListener('click', (event) => {
      if (event.target.closest('[data-goto-add]')) switchView('add');
      if (event.target.closest('[data-back-map]')) switchView('map');
      // 상세 시트는 내용이 다시 그려지므로 닫기 버튼은 문서 레벨에서 위임한다.
      if (event.target.closest('.sheet-close')) closeSheet();
    });

    const listRetry = $('#listRetry');
    if (listRetry) listRetry.addEventListener('click', () => loadPlaces());

    els.extractForm.addEventListener('submit', (event) => {
      event.preventDefault();
      runExtract();
    });

    els.sheetBackdrop.addEventListener('click', closeSheet);
    els.dialogBackdrop.addEventListener('click', (event) => {
      if (event.target === els.dialogBackdrop) closeDialog();
    });
    document.addEventListener('keydown', (event) => {
      if (!els.onboarding.hidden) {
        if (event.key === 'Escape') closeOnboarding();
        else if (event.key === 'ArrowRight') els.onboardingNext.click();
        else if (event.key === 'ArrowLeft') els.onboardingPrev.click();
        return;
      }
      if (event.key !== 'Escape') return;
      if (!els.dialogBackdrop.hidden) closeDialog();
      else if (!els.sheet.hidden) closeSheet();
    });

    const recenter = $('#btnRecenter');
    if (recenter) {
      recenter.addEventListener('click', () => {
        if (state.mapMode === 'leaflet' && state.map) {
          fitMapToPlaces();
        } else {
          renderFallbackMap();
        }
      });
    }
  }

  // ------------------------------------------------------------------ data
  async function refresh() {
    await Promise.all([loadMeta(), loadPlaces()]);
  }

  async function loadMeta() {
    state.meta = await api('/api/meta');
    renderRankingFilters();
    els.placeCount.textContent = `${state.meta.stats.total}곳`;
  }

  async function loadPlaces() {
    const params = new URLSearchParams();
    const [kind, value] = state.filterKey.split(':');
    if (kind === 'tag') params.set('tag', value);
    if (kind === 'status') params.set('status', value);
    if (kind === 'category') params.set('category', value);
    if (state.query) params.set('q', state.query);
    params.set('sort', 'recent');

    state.loading = true;
    state.error = null;
    renderList();
    try {
      const data = await api(`/api/places?${params.toString()}`);
      state.places = data.items;
      els.placeCount.textContent = `${data.total ?? data.items.length}곳`;
      if (!state.query && state.filterKey === 'all') {
        state.allPlaces = data.items;
      }
    } catch (err) {
      state.places = [];
      state.error = err && err.message ? err.message : '목록을 불러오지 못했어요.';
    }
    state.loading = false;
    renderList();
    renderMapPlaces();
  }

  // ------------------------------------------------------------------ mood
  /** 기분 추천: 지도 위 ✨ 버튼 → 시트에서 기분을 고른다. */
  function openMoodSheet() {
    if (!state.meta) return;
    const moods = state.meta.moods.filter((mood) => mood.key !== 'any');
    els.sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="sheet-top">
        <div>
          <p class="draft-eyebrow">기분 추천</p>
          <h2 class="sheet-title">오늘 기분은?</h2>
        </div>
        <button type="button" class="sheet-close" aria-label="닫기">✕</button>
      </div>
      <div class="mood-picker">${moods
        .map((mood) => `<button type="button" class="chip" data-mood="${escapeHtml(mood.key)}">${escapeHtml(mood.label)}</button>`)
        .join('')}</div>`;
    openSheet();
    $$('.sheet-close', els.sheet).forEach((button) => button.addEventListener('click', closeSheet));
    $$('[data-mood]', els.sheet).forEach((button) =>
      button.addEventListener('click', () => showMoodRecommendations(button.dataset.mood))
    );
  }

  async function showMoodRecommendations(moodKey) {
    try {
      const data = await api(`/api/recommendations?mood=${encodeURIComponent(moodKey)}&limit=3`);
      if (!data.items.length) {
        openRecSheet(data.mood_label, '<p class="empty-desc">담아 둔 곳이 아직 없어요.</p>');
        return;
      }
      const rows = data.items
        .map((item, index) => {
          const place = item.place;
          return `<button type="button" class="rec-card" data-place-id="${escapeHtml(place.id)}">
            <span class="rec-rank">${index + 1}</span>
            <span class="rec-body">
              <span class="rec-name">${escapeHtml(place.name)}</span>
              <span class="rec-reason">${escapeHtml(item.reason)}</span>
            </span>
            <span class="rec-score">${Math.round(item.score * 100)}%</span>
          </button>`;
        })
        .join('');
      openRecSheet(data.mood_label, `<div class="rec-list">${rows}</div>`);
    } catch (err) {
      toast(err.message);
    }
  }

  function openRecSheet(title, bodyHtml) {
    els.sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="sheet-top">
        <div>
          <p class="draft-eyebrow">기분 추천</p>
          <h2 class="sheet-title">${escapeHtml(title)}</h2>
        </div>
        <button type="button" class="sheet-close" aria-label="닫기">✕</button>
      </div>
      ${bodyHtml}`;
    openSheet();
    $$('.rec-card', els.sheet).forEach((card) =>
      card.addEventListener('click', () => {
        const id = card.dataset.placeId;
        closeSheet();
        switchView('map');
        const place = state.allPlaces.find((item) => item.id === id) || state.places.find((item) => item.id === id);
        if (place) focusPlace(place);
        setTimeout(() => openDetail(id), 260);
      })
    );
  }

  // ------------------------------------------------------------------ nearby
  const NEARBY_RADII = [
    { value: 500, label: '500m' },
    { value: 1000, label: '1km' },
  ];

  /** 브라우저 위치 1회 조회. 미지원·거절·시간 초과를 구분해 돌려준다. */
  function locateOnce() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject({ code: 0 });
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
        (error) => reject(error),
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
      );
    });
  }

  function nearbyMessage(error) {
    if (!error || error.code === 0) {
      return '이 브라우저에서는 위치를 쓸 수 없어요. 리스트에서 직접 골라 보세요.';
    }
    if (error.code === 1) {
      return '위치 권한이 꺼져 있어요. 주소창 왼쪽의 자물쇠(사이트 설정)에서 위치를 허용하면 내 주변을 볼 수 있어요.';
    }
    if (error.code === 3) {
      return '위치를 찾는 데 시간이 걸리고 있어요. 잠시 뒤 다시 눌러 주세요.';
    }
    return '현재 위치를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.';
  }

  function openNearbySheet() {
    state.nearby.items = [];
    state.nearby.matched = 0;
    state.nearby.message = null;
    state.nearby.loading = true;
    // 열 때마다 현재 위치를 새로 찾는다(그 사이 이동했을 수 있다).
    state.nearby.position = null;
    renderNearbySheet();
    openSheet();
    loadNearby().catch(() => undefined);
  }

  async function loadNearby(radius = state.nearby.radius) {
    state.nearby.radius = radius;
    state.nearby.loading = true;
    state.nearby.message = null;
    renderNearbySheet();
    try {
      if (!state.nearby.position) {
        try {
          state.nearby.position = await locateOnce();
        } catch (error) {
          state.nearby.loading = false;
          state.nearby.message = nearbyMessage(error);
          renderNearbySheet();
          return;
        }
      }
      const { lat, lng } = state.nearby.position;
      const params = new URLSearchParams({ lat, lng, radius_m: String(radius), status: 'before', limit: '10' });
      const data = await api(`/api/places/nearby?${params.toString()}`);
      state.nearby.items = data.items || [];
      state.nearby.loading = false;
      state.nearby.matched = data.matched ?? data.items.length;
      if (!state.nearby.items.length) {
        state.nearby.message = `반경 ${radius === 1000 ? '1km' : `${radius}m`} 안에 저장한 가볼 곳이 없어요. 조금 걸어가며 다시 눌러 보세요.`;
      }
      renderNearbySheet();
    } catch (err) {
      state.nearby.loading = false;
      state.nearby.message = err && err.message ? err.message : '내 주변을 불러오지 못했어요.';
      renderNearbySheet();
    }
  }

  function renderNearbySheet() {
    const { radius, loading, items, message, matched } = state.nearby;
    const radiusChips = NEARBY_RADII.map(
      (option) =>
        `<button type="button" class="chip${option.value === radius ? ' is-active' : ''}" data-nearby-radius="${option.value}">${option.label}</button>`
    ).join('');

    let body;
    if (loading) {
      body = `<p class="nearby-empty">내 위치를 찾고 주변 저장 장소를 확인하는 중…</p>`;
    } else if (items.length) {
      body = `<div class="nearby-list">${items
        .map(
          (place) => `<button type="button" class="nearby-row" data-nearby-place="${escapeHtml(place.id)}">
            <span class="nearby-dist">${escapeHtml(place.distance_label || `${place.distance_m}m`)}</span>
            <span class="nearby-body">
              <span class="nearby-name">${CATEGORY_EMOJI[place.category] || '📍'} ${escapeHtml(place.name)}</span>
              <span class="nearby-meta">${escapeHtml(place.region || '지역 미지정')} · ${escapeHtml(place.category)}${place.status === 'visited' ? ' · 방문 완료' : ''}</span>
            </span>
          </button>`
        )
        .join('')}</div>`;
    } else {
      body = `<p class="nearby-empty">${escapeHtml(message || '반경 안에 저장한 가볼 곳이 없어요.')}</p>`;
    }

    els.sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="sheet-top">
        <div>
          <p class="draft-eyebrow">📍 내 주변</p>
          <h2 class="sheet-title">지금 가까운 가볼 곳</h2>
          <p class="sheet-sub">${loading ? '내 위치를 확인하는 중' : `반경 ${radius === 1000 ? '1km' : `${radius}m`} · ${items.length}곳${matched && matched > items.length ? ` (총 ${matched}곳)` : ''}`}</p>
        </div>
        <button type="button" class="sheet-close" aria-label="닫기">✕</button>
      </div>
      <div class="nearby-toolbar">
        <span class="nearby-hint">위치는 서버에 저장되지 않아요</span>
        <div class="filter-strip" style="padding:0">${radiusChips}</div>
      </div>
      ${body}`;

    $$('.sheet-close', els.sheet).forEach((button) => button.addEventListener('click', closeSheet));
    $$('[data-nearby-radius]', els.sheet).forEach((chip) =>
      chip.addEventListener('click', () => {
        if (Number(chip.dataset.nearbyRadius) === state.nearby.radius) return;
        loadNearby(Number(chip.dataset.nearbyRadius)).catch((err) => toast(err.message));
      })
    );
    $$('[data-nearby-place]', els.sheet).forEach((row) =>
      row.addEventListener('click', () => {
        const place = items.find((item) => item.id === row.dataset.nearbyPlace);
        if (!place) return;
        closeSheet();
        openDetail(place.id, place);
      })
    );
  }

  // ------------------------------------------------------------------ list
  function renderFilterChips() {
    const html = FILTERS.map(
      (filter) =>
        `<button type="button" class="chip${filter.key === state.filterKey ? ' is-active' : ''}" data-key="${filter.key}" role="tab" aria-selected="${filter.key === state.filterKey}">${filter.label}</button>`
    ).join('');
    els.filterChips.innerHTML = html;
    if (els.listFilterChips) els.listFilterChips.innerHTML = html;
  }

  function renderList() {
    const items = state.places;
    renderMiniSheet();
    els.listCount.textContent = `${items.length}곳`;
    els.listSortLabel.textContent = state.query ? `"${state.query}" 검색` : '최근 담은 순';
    const showSkeleton = Boolean(state.loading) && items.length === 0;
    els.listSkeleton.hidden = !showSkeleton;
    els.listError.hidden = !state.error;
    if (state.error) els.listErrorText.textContent = state.error;
    els.listEmpty.hidden = items.length > 0 || showSkeleton || Boolean(state.error);
    els.cardList.hidden = items.length === 0;

    els.cardList.innerHTML = items
      .map((place) => {
        const tags = (place.tags || []).slice(0, 3);
        const more = (place.tags || []).length - tags.length;
        const tagHtml = tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('') +
          (more > 0 ? `<span class="tag tag-more">+${more}</span>` : '');
        return `<button type="button" class="card" data-place-id="${escapeHtml(place.id)}" aria-label="${escapeHtml(place.name)} 상세 보기">
          <span class="card-thumb thumb-${place.category}">${CATEGORY_EMOJI[place.category] || '📍'}</span>
          <span class="card-body">
            <span class="card-top">
              <span class="card-name">${escapeHtml(place.name)}</span>
              ${place.is_sample ? '<span class="badge badge-sample">샘플</span>' : ''}
            </span>
            <span class="card-sub">${escapeHtml(place.region || '지역 미지정')} · ${escapeHtml(place.category)}${
              place.status === 'visited' ? ' <span class="badge badge-visited">다녀옴</span>' : ''
            }</span>
            ${starsMarkup(place.rating)}
            <span class="tag-row">${tagHtml}</span>
            ${place.note ? `<span class="card-note">📝 ${escapeHtml(place.note)}</span>` : ''}
          </span>
        </button>`;
      })
      .join('');

    $$('.card', els.cardList).forEach((card) =>
      card.addEventListener('click', () => openDetail(card.dataset.placeId))
    );
  }

  // ------------------------------------------------------------------ map
  function initMap() {
    loadLeaflet()
      .then(setupLeaflet)
      .catch(() => {
        state.mapMode = 'fallback';
        renderFallbackMap();
      });
  }

  function loadLeaflet() {
    return new Promise((resolve, reject) => {
      if (window.L) { resolve(); return; }
      if (!document.querySelector('link[data-leaflet]')) {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = LEAFLET_CSS;
        css.dataset.leaflet = '1';
        document.head.appendChild(css);
      }
      const script = document.createElement('script');
      script.src = LEAFLET_JS;
      script.async = true;
      const timer = setTimeout(() => reject(new Error('leaflet timeout')), 5000);
      script.onload = () => { clearTimeout(timer); resolve(); };
      script.onerror = () => { clearTimeout(timer); reject(new Error('leaflet error')); };
      document.head.appendChild(script);
    });
  }

  function setupLeaflet() {
    const map = window.L.map(els.mapCanvas, { zoomControl: false, attributionControl: true, minZoom: 6 }).setView(SEOUL, 11);
    window.L.tileLayer(TILE_URL, {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    state.map = map;
    state.mapMode = 'leaflet';
    state.markerLayer = window.L.layerGroup().addTo(map);

    let tileLoads = 0;
    map.eachLayer((layer) => {
      if (layer.on) layer.on('tileload', () => { tileLoads += 1; });
    });
    setTimeout(() => {
      if (tileLoads === 0 && state.mapMode === 'leaflet') {
        // 타일 서버가 막혀 있으면 자체 도식 지도로 전환한다.
        map.remove();
        state.map = null;
        state.mapMode = 'fallback';
        renderFallbackMap();
      }
    }, 4500);

    map.on('zoomend moveend', () => scheduleLabelLayout());
    renderMapPlaces();
    fitMapToPlaces();
  }

  function fitMapToPlaces() {
    if (state.mapMode !== 'leaflet' || !state.map || !window.L) return;
    const pinned = state.places.filter((place) => place.lat != null && place.lng != null);
    if (!pinned.length) {
      state.map.setView(SEOUL, 11);
      return;
    }
    const bounds = window.L.latLngBounds(pinned.map((place) => [place.lat, place.lng]));
    state.map.fitBounds(bounds, { padding: [56, 56], maxZoom: 14 });
  }

  let labelTimer = null;
  function scheduleLabelLayout() {
    clearTimeout(labelTimer);
    labelTimer = setTimeout(layoutPinLabels, 90);
  }

  // 가까운 핀이 겹치면 뒤쪽 핀의 이름표를 접어 지도를 깔끔하게 유지한다.
  function layoutPinLabels() {
    if (state.mapMode !== 'leaflet' || !state.map) return;
    const placed = [];
    state.markerLayer.eachLayer((layer) => {
      const el = layer.getElement && layer.getElement();
      if (!el) return;
      const body = el.querySelector('.pin-body');
      if (!body) return;
      const title = (layer.options.title || '');
      const width = Math.min(116, 16 + [...title].length * 7.4);
      const point = state.map.latLngToContainerPoint(layer.getLatLng());
      const rect = { left: point.x - width / 2, right: point.x + width / 2, top: point.y + 14, bottom: point.y + 34 };
      const overlaps = placed.some(
        (other) =>
          rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top
      );
      el.classList.toggle('is-collapsed', overlaps);
      if (!overlaps) placed.push(rect);
    });
  }

  function renderMapPlaces() {
    if (state.mapMode === 'leaflet' && state.map) {
      state.markerLayer.clearLayers();
      state.places.forEach((place) => {
        if (place.lat == null || place.lng == null || !window.L) return;
        const icon = window.L.divIcon({
          className: `map-pin${place.status === 'visited' ? ' is-visited' : ''}`,
          html: `<div class="pin-body"><span class="pin-emoji">${CATEGORY_EMOJI[place.category] || '📍'}</span><span class="pin-label">${escapeHtml(place.name)}</span></div>`,
          iconSize: null,
          iconAnchor: [16, 16],
        });
        window.L.marker([place.lat, place.lng], { icon, title: place.name })
          .addTo(state.markerLayer)
          .on('click', () => openDetail(place.id));
      });
      scheduleLabelLayout();
      if (!state.mapFitted) {
        state.mapFitted = true;
        fitMapToPlaces();
      }
    } else if (state.mapMode === 'fallback') {
      renderFallbackMap();
    }
    renderNoCoordStrip();
  }

  // ------------------------------------------------------------------ mini sheet
  /** 지도 위 미니 시트: 지금 필터의 장소를 짧은 행으로 보여 준다. */
  function renderMiniSheet() {
    if (!els.miniSheet) return;
    const items = state.places;
    els.miniTitle.textContent = state.query ? `검색 ${items.length}곳` : `저장한 곳 ${items.length}곳`;
    if (!items.length) {
      els.miniList.innerHTML = state.loading
        ? '<p class="mini-empty">불러오는 중…</p>'
        : state.error
          ? `<button type="button" class="mini-empty mini-retry" id="miniRetry">목록을 불러오지 못했어요 · 다시 시도</button>`
          : '<p class="mini-empty">아직 저장한 곳이 없어요.</p>';
      const retry = $('#miniRetry', els.miniList);
      if (retry) retry.addEventListener('click', () => loadPlaces());
      return;
    }
    els.miniList.innerHTML = items
      .slice(0, 40)
      .map((place) => {
        const meta = [place.region || '지역 미지정', place.category].filter(Boolean).join(' · ');
        const mark = place.status === 'visited'
          ? '<span class="mini-tag is-visited">다녀옴</span>'
          : place.rating
            ? `<span class="mini-tag">★ ${place.rating}</span>`
            : '';
        return `<button type="button" class="mini-row" data-place-id="${escapeHtml(place.id)}">
          <span class="mini-emoji">${CATEGORY_EMOJI[place.category] || '📍'}</span>
          <span class="mini-row-body">
            <span class="mini-name">${escapeHtml(place.name)}</span>
            <span class="mini-meta">${escapeHtml(meta)}</span>
          </span>
          ${mark}
        </button>`;
      })
      .join('');
    $$('.mini-row', els.miniList).forEach((row) =>
      row.addEventListener('click', () => openDetail(row.dataset.placeId))
    );
  }

  function setMiniOpen(open) {
    state.miniOpen = open;
    els.miniSheet.classList.toggle('is-open', open);
    if (els.mapWrap) els.mapWrap.classList.toggle('is-mini-open', open);
    els.miniToggle.setAttribute('aria-expanded', String(open));
    els.miniToggle.setAttribute('aria-label', open ? '저장한 곳 목록 접기' : '저장한 곳 목록 펼치기');
    els.miniMore.textContent = open ? '접기' : '전체 보기';
    if (state.mapMode === 'leaflet' && state.map) setTimeout(() => state.map.invalidateSize(), 230);
  }

  // ------------------------------------------------------------------ onboarding
  /** 온보딩을 틀 수 있는 화면인지: 메인 홈(/)만. 공유 랜딩(/m/{slug})은 서버가 다른 HTML을 준다. */
  function onboardingAllowedHere() {
    const path = window.location.pathname;
    if (path !== '/' && path !== '/index.html') return false;
    const params = new URLSearchParams(window.location.search);
    // iOS 공유 확장·딥링크로 바로 추출 화면을 열 때는 가로막지 않는다.
    if (params.get('url') || params.get('text')) return false;
    // Playwright 같은 자동화가 새 브라우저로 첫 화면을 열 때도 가로막지 않는다.
    if (navigator.webdriver) return false;
    return true;
  }

  function onboardingRequested() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('onboarding') === '1') return true;
    if (!onboardingAllowedHere()) return false;
    if (params.get('onboarding') === '0' || params.get('onboarding') === 'off') return false;
    try {
      return !window.localStorage.getItem(ONBOARDING_KEY);
    } catch (err) {
      return false;
    }
  }

  function openOnboarding() {
    state.onboarding.step = 0;
    renderOnboardingStep();
    els.onboarding.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeOnboarding() {
    els.onboarding.hidden = true;
    document.body.style.overflow = els.sheet.hidden ? '' : 'hidden';
    try {
      window.localStorage.setItem(ONBOARDING_KEY, new Date().toISOString());
    } catch (err) {
      /* 저장 못 해도 이번 화면은 닫는다. */
    }
  }

  function renderOnboardingStep() {
    const step = state.onboarding.step;
    $$('.onboarding-step', els.onboarding).forEach((el) => {
      el.hidden = Number(el.dataset.step) !== step;
    });
    els.onboardingDots.innerHTML = [0, 1, 2]
      .map((index) => `<span class="${index === step ? 'is-on' : ''}"></span>`)
      .join('');
    els.onboardingPrev.disabled = step === 0;
    els.onboardingPrev.style.visibility = step === 0 ? 'hidden' : 'visible';
    els.onboardingNext.textContent = step === 2 ? '시작하기' : '다음';
  }

  function renderNoCoordStrip() {
    const missing = state.places.filter((place) => place.lat == null || place.lng == null);
    if (!missing.length) {
      els.noCoordStrip.hidden = true;
      els.noCoordStrip.innerHTML = '';
      return;
    }
    els.noCoordStrip.hidden = false;
    els.noCoordStrip.innerHTML = `<span class="no-coord-label">위치 미지정</span>` +
      missing
        .map(
          (place) =>
            `<button type="button" class="no-coord-chip" data-place-id="${escapeHtml(place.id)}">${escapeHtml(place.name)}<span>${escapeHtml(place.region || '지역 미지정')}</span></button>`
        )
        .join('');
    $$('.no-coord-chip', els.noCoordStrip).forEach((chip) =>
      chip.addEventListener('click', () => openDetail(chip.dataset.placeId))
    );
  }

  function renderFallbackMap() {
    const wrap = els.mapCanvas.parentElement;
    let fallback = $('.map-fallback', wrap);
    if (!fallback) {
      fallback = document.createElement('div');
      fallback.className = 'map-fallback';
      wrap.appendChild(fallback);
    }
    if (state.mapMode === 'leaflet') return;

    const pinned = state.places.filter((place) => place.lat != null && place.lng != null);
    if (!pinned.length) {
      fallback.innerHTML = `<div class="fallback-note">좌표가 있는 곳이 아직 없어요</div>`;
      return;
    }
    const lats = pinned.map((place) => place.lat);
    const lngs = pinned.map((place) => place.lng);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const latSpan = Math.max(maxLat - minLat, 0.02);
    const lngSpan = Math.max(maxLng - minLng, 0.02);
    const pad = 16;

    const project = (lat, lng) => ({
      x: pad + ((lng - minLng) / lngSpan) * (100 - pad * 2),
      y: pad + ((maxLat - lat) / latSpan) * (100 - pad * 2),
    });

    const regions = [...new Set(pinned.map((place) => place.region).filter(Boolean))];
    const labels = regions
      .map((region) => {
        const sample = pinned.find((place) => place.region === region);
        const { x, y } = project(sample.lat, sample.lng);
        return `<span class="fallback-label" style="left:${x}%;top:${Math.max(2, y - 12)}%">${escapeHtml(region)}</span>`;
      })
      .join('');

    const pins = pinned
      .map((place) => {
        const { x, y } = project(place.lat, place.lng);
        return `<button type="button" class="fallback-pin${place.status === 'visited' ? ' is-visited' : ''}" style="left:${x}%;top:${y}%" data-place-id="${escapeHtml(place.id)}">${CATEGORY_EMOJI[place.category] || '📍'} ${escapeHtml(place.name)}</button>`;
      })
      .join('');

    fallback.innerHTML = `${labels}${pins}<div class="fallback-note">오프라인 지도 · ${pinned.length}곳</div>`;
    $$('.fallback-pin', fallback).forEach((pin) => pin.addEventListener('click', () => openDetail(pin.dataset.placeId)));
  }

  function focusPlace(place) {
    if (place.lat == null || place.lng == null) return;
    if (state.mapMode === 'leaflet' && state.map) {
      state.map.setView([place.lat, place.lng], 15, { animate: true });
    }
  }

  // ------------------------------------------------------------------ ranking
  function renderRankingPeriod() {
    if (!els.rankingPeriod) return;
    $$('button[data-period]', els.rankingPeriod).forEach((button) => {
      const on = button.dataset.period === state.ranking.period;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-selected', String(on));
    });
    if (els.rankingPeriodLabel) els.rankingPeriodLabel.textContent = PERIOD_LABELS[state.ranking.period] || '전체 기간';
  }

  function rankingRegions() {
    const mine = (state.allPlaces.length ? state.allPlaces : state.places)
      .map((place) => place.region)
      .filter(Boolean);
    return [...new Set([...mine, ...HOT_REGIONS])].slice(0, 10);
  }

  function renderRankingFilters() {
    if (!els.rankingCategoryChips) return;
    renderRankingPeriod();
    const categories = state.meta ? state.meta.categories : ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'];
    els.rankingCategoryChips.innerHTML = ['', ...categories]
      .map((category) => {
        const on = (state.ranking.category || '') === category;
        const label = category || '전체';
        return `<button type="button" class="chip${on ? ' is-active' : ''}" data-category="${escapeHtml(category)}" role="tab" aria-selected="${on}">${escapeHtml(label)}</button>`;
      })
      .join('');
    els.rankingRegionChips.innerHTML = ['', ...rankingRegions()]
      .map((region) => {
        const on = (state.ranking.region || '') === region;
        const label = region || '모든 지역';
        return `<button type="button" class="chip${on ? ' is-active' : ''}" data-region="${escapeHtml(region)}" role="tab" aria-selected="${on}">${escapeHtml(label)}</button>`;
      })
      .join('');
  }

  async function loadRankings() {
    renderRankingPeriod();
    els.rankingCount.textContent = '불러오는 중…';
    state.ranking.error = null;
    els.rankingError.hidden = true;
    const params = new URLSearchParams();
    params.set('period', state.ranking.period);
    params.set('limit', '20');
    if (state.ranking.region) params.set('region', state.ranking.region);
    if (state.ranking.category) params.set('category', state.ranking.category);
    try {
      const data = await api(`/api/rankings?${params.toString()}`);
      state.ranking.items = data.items || [];
      state.ranking.message = data.message || null;
      renderRankings();
    } catch (err) {
      state.ranking.items = [];
      state.ranking.error = err && err.message ? err.message : '순위를 불러오지 못했어요.';
      els.rankingErrorText.textContent = state.ranking.error;
      els.rankingError.hidden = false;
      renderRankings();
    }
  }

  function trendMarkup(trend) {
    if (!trend) return '';
    const change = Number(trend.change) || 0;
    const windowLabel = state.ranking.period === 'week' ? '지난주' : '지난달';
    if (change > 0) return `<span class="rank-trend">↑${change} ${windowLabel} 대비</span>`;
    if (change < 0) return `<span class="rank-trend is-down">↓${Math.abs(change)} ${windowLabel} 대비</span>`;
    return `<span class="rank-trend is-flat">${windowLabel}와 같음</span>`;
  }

  function renderRankings() {
    if (!els.rankList) return;
    const items = state.ranking.items;
    els.rankingCount.textContent = `${items.length}곳`;
    els.rankingEmpty.hidden = items.length > 0 || Boolean(state.ranking.error);
    els.rankList.hidden = items.length === 0;
    if (!items.length) {
      els.rankingEmpty.querySelector('#rankingEmptyDesc').textContent =
        state.ranking.message || '사람들이 장소를 많이 저장하면 이곳에 인기 순위가 채워져요.';
      els.rankList.innerHTML = '';
      return;
    }

    els.rankList.innerHTML = items
      .map((item) => {
        const top = item.rank <= 3 ? ` is-top` : '';
        const menus = (item.menus || [])
          .slice(0, 2)
          .map((menu) => (menu.price == null ? menu.name : `${menu.name} ${formatPrice(menu.price)}`))
          .join(' · ');
        const tags = (item.tags || [])
          .slice(0, 3)
          .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
          .join('');
        const savedButton = item.already_saved
          ? `<button type="button" class="btn btn-sm btn-saved" data-save-key="${escapeHtml(item.key)}" data-saved="1" disabled>담김 ✓</button>`
          : `<button type="button" class="btn btn-primary btn-sm" data-save-key="${escapeHtml(item.key)}">❤️ 담기</button>`;
        const placeAttr = item.my_place_id ? ` data-place-id="${escapeHtml(item.my_place_id)}"` : '';
        return `<article class="rank-card${top}"${placeAttr}>
          <div class="rank-badge rank-${item.rank}${item.sponsored ? ' rank-ad' : ''}">${item.sponsored ? '광고' : item.rank}</div>
          <div class="rank-body">
            <div class="rank-top">
              <h3 class="rank-name">${escapeHtml(item.name)}</h3>
              <span class="rank-cat">${CATEGORY_EMOJI[item.category] || '📍'} ${escapeHtml(item.category)}</span>
            </div>
            <p class="rank-sub">${escapeHtml(item.region || '지역 미지정')}${item.address ? ` · ${escapeHtml(item.address)}` : ''}${
              item.sponsored ? '<span class="badge badge-sponsored">광고</span>' : ''
            }</p>
            <p class="rank-stats"><strong>${item.user_count}명</strong>이 저장 · 총 ${item.save_count}회</p>
            ${menus ? `<p class="rank-menus">🍽️ ${escapeHtml(menus)}</p>` : ''}
            ${tags ? `<div class="tag-row">${tags}</div>` : ''}
            <div class="rank-actions">
              <span>${trendMarkup(item.trend)}</span>
              ${savedButton}
            </div>
          </div>
        </article>`;
      })
      .join('');
  }

  async function saveRankingItem(key, button) {
    if (!key || button.dataset.saved === '1') return;
    const original = button.textContent;
    button.disabled = true;
    button.textContent = '담는 중…';
    try {
      const result = await api(`/api/rankings/${encodeURIComponent(key)}/save`, { method: 'POST' });
      const item = state.ranking.items.find((entry) => entry.key === key);
      if (item) {
        item.already_saved = true;
        item.my_place_id = result.place_id;
      }
      toast(result.created ? `"${result.place.name}" 땅콩에 담았어요 🥜` : `"${result.place.name}"은 이미 내 땅콩 지도에 있어요`);
      await refresh();
      renderRankingFilters();
      renderRankings();
    } catch (err) {
      button.disabled = false;
      button.textContent = original;
      toast(err.message);
    }
  }

  // ------------------------------------------------------------------ views
  function switchView(view) {
    state.view = view;
    ['map', 'list', 'add', 'ranking'].forEach((name) => {
      const section = $(`#view-${name}`);
      if (section) section.hidden = name !== view;
    });
    $$('.tab').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.view === view));
    if (view === 'map') {
      renderMiniSheet();
      if (state.mapMode === 'leaflet' && state.map) setTimeout(() => state.map.invalidateSize(), 60);
      else if (state.mapMode === 'fallback') renderFallbackMap();
    }
    if (view === 'list') renderList();
    if (view === 'ranking') {
      renderRankingFilters();
      loadRankings();
    }
  }

  // ------------------------------------------------------------------ extract
  async function runExtract() {
    const url = els.urlInput.value.trim();
    const text = els.textInput.value.trim();
    if (!url && !text) {
      toast('링크나 캡션을 먼저 넣어 주세요 ❤️');
      els.urlInput.focus();
      return;
    }
    els.btnExtract.disabled = true;
    els.btnExtract.classList.add('is-loading');
    els.draftResult.hidden = true;
    els.draftLoading.hidden = false;
    els.draftLoading.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    try {
      const data = await api('/api/places/extract', { method: 'POST', body: { url, text } });
      state.draft = data.draft;
      state.draftTags = new Set(data.draft.tags || []);
      renderDraft(data);
    } catch (err) {
      toast(err.message);
    } finally {
      els.btnExtract.disabled = false;
      els.btnExtract.classList.remove('is-loading');
      els.draftLoading.hidden = true;
    }
  }

  function renderDraft(data) {
    const draft = data.draft;
    const review = new Set(data.needs_review || []);
    state.draftCoordSource = null;
    const categoryOptions = (state.meta ? state.meta.categories : ['맛집', '카페', '술집', '쇼핑', '숙소', '기타'])
      .map((category) => `<option value="${category}"${category === draft.category ? ' selected' : ''}>${category}</option>`)
      .join('');
    const tagVocab = state.meta ? state.meta.tags : [];
    const menuText = (draft.menus || [])
      .map((item) => (item.price == null ? item.name : `${item.name} ${Number(item.price).toLocaleString('ko-KR')}원`))
      .join('\n');
    const searchQuery = [draft.name, draft.region].filter(Boolean).join(' ');
    const priceHint = draft.price_range && draft.price_range.label ? `가격대 ${draft.price_range.label}. ` : '';
    const coordHintText = draft.coord_accuracy === 'exact'
      ? '정확한 좌표를 찾았어요.'
      : '동네 중심 좌표예요. 후보 위치 다시 찾기나 지도 핀으로 보정할 수 있어요.';
    // 로그인 벽으로 부분 성공해도 캡션을 더하면 정확해진다: 같은 입력란으로 이어 준다.
    const captionNudge = !data.seek_text
      && (data.warnings || []).some((warning) => warning.includes('캡션') || warning.includes('본문'));
    const candidates = data.candidates || [];
    const candidateChips = candidates
      .map(
        (candidate) =>
          `<button type="button" class="candidate-chip" data-candidate-name="${escapeHtml(candidate.name)}" data-candidate-region="${escapeHtml(candidate.region || '')}">${escapeHtml(candidate.name)}</button>`
      )
      .join('');

    els.draftResult.hidden = false;
    els.draftTitle.textContent = draft.name || '장소 초안';
    if (els.draftEyebrow) {
      els.draftEyebrow.textContent = draft.source_label ? `${draft.source_label}에서 추출` : '추출 결과';
    }
    if (els.draftSourceBadge) {
      const platformLabel = draft.source_platform && draft.source_platform !== 'none' ? PLATFORM_LABELS[draft.source_platform] : null;
      els.draftSourceBadge.hidden = !platformLabel;
      els.draftSourceBadge.textContent = platformLabel || '';
    }
    const percent = Math.round((data.confidence || 0) * 100);
    els.confidenceFill.style.width = `${percent}%`;
    els.confidenceLabel.textContent = `정확도 ${percent}%`;

    if (data.warnings && data.warnings.length) {
      els.draftWarnings.hidden = false;
      els.draftWarnings.innerHTML = data.warnings.map((warning) => `<span>• ${escapeHtml(warning)}</span>`).join('');
    } else {
      els.draftWarnings.hidden = true;
      els.draftWarnings.innerHTML = '';
    }

    els.draftForm.innerHTML = `
      ${captionNudge ? `<div class="draft-caption-nudge">
        <p>캡션(본문)도 같이 붙여넣으면 더 정확해요.</p>
        <button type="button" class="btn btn-ghost btn-sm" id="draftCaptionBtn">캡션 넣고 다시 추출</button>
      </div>` : ''}
      <div class="draft-grid">
        <div class="draft-field wide${review.has('name') ? ' needs-review' : ''}">
          <span>가게명 *</span>
          <input type="text" name="name" value="${escapeHtml(draft.name)}" placeholder="예) 어니언 성수" />
          ${candidateChips ? `<div class="candidate-chips"><span>다른 후보</span>${candidateChips}</div>` : ''}
        </div>
        <div class="draft-field${review.has('region') ? ' needs-review' : ''}">
          <span>지역</span>
          <input type="text" name="region" value="${escapeHtml(draft.region || '')}" placeholder="예) 성수동" />
        </div>
        <div class="draft-field">
          <span>카테고리${draft.category_detail ? ` <span class="opt">${escapeHtml(draft.category_detail)}</span>` : ''}</span>
          <select name="category">${categoryOptions}</select>
        </div>
        <div class="draft-field wide${review.has('address') ? ' needs-review' : ''}">
          <span>주소</span>
          <input type="text" name="address" value="${escapeHtml(draft.address || '')}" placeholder="도로명 주소 (선택)" />
        </div>
        <div class="draft-field wide place-search">
          <span>후보 위치 다시 찾기</span>
          <div class="place-search-row">
            <input type="search" id="placeSearchInput" value="${escapeHtml(searchQuery)}" placeholder="가게명이나 주소로 검색" autocomplete="off" />
            <button type="button" class="btn btn-ghost btn-sm" id="placeSearchBtn">검색</button>
          </div>
          <div class="place-search-results" id="placeSearchResults" hidden></div>
        </div>
        <div class="draft-field wide${review.has('menus') ? ' needs-review' : ''}">
          <span>대표 메뉴 (한 줄에 하나, "이름 12,000원")</span>
          <textarea name="menus" rows="3" placeholder="팡도르 7,000원">${escapeHtml(menuText)}</textarea>
        </div>
        <div class="draft-field wide">
          <span>한줄 소개</span>
          <textarea name="summary" rows="2">${escapeHtml(draft.summary || '')}</textarea>
        </div>
        <div class="draft-field wide">
          <span>태그</span>
          <div class="tag-picker" id="draftTagPicker">
            ${tagVocab
              .map(
                (tag) =>
                  `<button type="button" class="tag-option${state.draftTags.has(tag) ? ' is-on' : ''}" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="draft-field wide">
          <span>가까운 역 <span class="opt">선택</span></span>
          <input type="text" name="station" value="${escapeHtml(draft.station || '')}" placeholder="예) 2호선 성수역 3번 출구" />
        </div>
        <div class="draft-field${review.has('coords') ? ' needs-review' : ''}">
          <span>위도</span>
          <input type="number" name="lat" step="0.0001" value="${draft.lat ?? ''}" placeholder="37.5445" />
        </div>
        <div class="draft-field${review.has('coords') ? ' needs-review' : ''}">
          <span>경도</span>
          <input type="number" name="lng" step="0.0001" value="${draft.lng ?? ''}" placeholder="127.0557" />
        </div>
        <p class="coord-hint wide">${escapeHtml(`${priceHint}${coordHintText}`)}</p>
      </div>
      <div class="draft-actions">
        <button type="button" class="btn btn-ghost" id="draftCancel">취소</button>
        <button type="button" class="btn btn-primary" id="draftSave">땅콩 담기 🥜</button>
      </div>`;

    $$('.tag-option', els.draftForm).forEach((button) =>
      button.addEventListener('click', () => {
        const tag = button.dataset.tag;
        if (state.draftTags.has(tag)) state.draftTags.delete(tag);
        else if (state.draftTags.size < 5) state.draftTags.add(tag);
        else { toast('태그는 5개까지 고를 수 있어요'); return; }
        button.classList.toggle('is-on', state.draftTags.has(tag));
      })
    );
    $('#draftCancel').addEventListener('click', () => {
      els.draftResult.hidden = true;
      state.draft = null;
      els.draftForm.innerHTML = '';
    });
    $('#draftSave').addEventListener('click', saveDraft);
    const captionBtn = $('#draftCaptionBtn', els.draftForm);
    if (captionBtn) {
      captionBtn.addEventListener('click', () => {
        // 입력란에 캡션이 이미 있으면 바로 다시 추출, 비었으면 입력란으로 안내한다.
        if (els.textInput.value.trim()) {
          runExtract();
          return;
        }
        els.textInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
        els.textInput.focus();
        toast('캡션을 붙여넣고 다시 땅콩 담기를 눌러 주세요');
      });
    }
    $$('.candidate-chip', els.draftForm).forEach((chip) =>
      chip.addEventListener('click', () => {
        const nameInput = els.draftForm.querySelector('[name="name"]');
        if (nameInput) nameInput.value = chip.dataset.candidateName || nameInput.value;
        const regionInput = els.draftForm.querySelector('[name="region"]');
        if (regionInput && chip.dataset.candidateRegion) regionInput.value = chip.dataset.candidateRegion;
      })
    );
    bindPlaceSearch();
    ['lat', 'lng'].forEach((name) => {
      const field = els.draftForm.querySelector(`[name="${name}"]`);
      if (field) field.addEventListener('input', () => { state.draftCoordSource = null; });
    });
    els.draftResult.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // --- 장소 후보 다시 찾기 -------------------------------------------------
  function bindPlaceSearch() {
    const input = $('#placeSearchInput', els.draftForm);
    const button = $('#placeSearchBtn', els.draftForm);
    if (!input || !button) return;
    button.addEventListener('click', runPlaceSearch);
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      runPlaceSearch();
    });
  }

  async function runPlaceSearch() {
    const input = $('#placeSearchInput', els.draftForm);
    const results = $('#placeSearchResults', els.draftForm);
    const button = $('#placeSearchBtn', els.draftForm);
    if (!input || !results || !button) return;
    const query = input.value.trim();
    if (!query) {
      toast('가게명이나 주소를 넣어 주세요');
      input.focus();
      return;
    }
    button.disabled = true;
    button.textContent = '찾는 중…';
    try {
      const data = await api(`/api/places/search?q=${encodeURIComponent(query)}&limit=5`);
      renderPlaceCandidates(data);
    } catch (err) {
      results.hidden = false;
      results.innerHTML = `<p class="place-search-empty">${escapeHtml(err.message)}</p>`;
    } finally {
      button.disabled = false;
      button.textContent = '검색';
    }
  }

  function renderPlaceCandidates(data) {
    const results = $('#placeSearchResults', els.draftForm);
    if (!results) return;
    const items = data.items || [];
    const providerLabel = { kakao: '카카오', naver: '네이버', nominatim: 'OpenStreetMap', offline: '동네 사전' }[data.provider] || '';
    const warnings = (data.warnings || []).map((warning) => `<p class="place-search-warn">${escapeHtml(warning)}</p>`).join('');
    results.hidden = false;
    if (!items.length) {
      results.innerHTML = `<p class="place-search-empty">후보를 찾지 못했어요. 동네 이름을 함께 넣어 보세요.</p>${warnings}`;
      return;
    }
    const rows = items
      .map((item, index) => {
        const address = item.road_address || item.address || '';
        const meta = [item.precision === 'approx' ? '동네 중심' : '정확 좌표', item.category, item.phone].filter(Boolean).join(' · ');
        return `<button type="button" class="place-candidate" data-index="${index}">
          <span class="place-candidate-name">${escapeHtml(item.name)}</span>
          ${address ? `<span class="place-candidate-addr">${escapeHtml(address)}</span>` : ''}
          <span class="place-candidate-meta">${escapeHtml(meta)}</span>
        </button>`;
      })
      .join('');
    const source = providerLabel ? `${providerLabel} 결과 ${items.length}곳${data.cached ? ' · 캐시' : ''}` : `${items.length}곳`;
    results.innerHTML = `<p class="place-search-source">${escapeHtml(source)}</p><div class="place-candidate-list">${rows}</div>${warnings}`;
    $$('.place-candidate', results).forEach((button) =>
      button.addEventListener('click', () => applyCandidate(items[Number(button.dataset.index)]))
    );
  }

  function applyCandidate(candidate) {
    if (!candidate || candidate.lat == null || candidate.lng == null) return;
    const form = els.draftForm;
    const setValue = (name, value) => {
      const field = form.querySelector(`[name="${name}"]`);
      if (field) field.value = value;
    };
    setValue('lat', Number(candidate.lat).toFixed(6));
    setValue('lng', Number(candidate.lng).toFixed(6));
    const address = candidate.road_address || candidate.address;
    if (address) setValue('address', address);
    state.draftCoordSource = candidate.precision === 'approx' ? 'approx' : 'exact';
    const hint = $('.coord-hint', form);
    if (hint) {
      const priceHint = state.draft && state.draft.price_range && state.draft.price_range.label
        ? `가격대 ${state.draft.price_range.label}. `
        : '';
      hint.textContent = `${priceHint}${candidate.precision === 'approx'
        ? '동네 중심 좌표로 채웠어요. 가게명을 조금 더 넣어 다시 찾아보세요.'
        : `${candidate.name}의 정확한 좌표로 채웠어요.`}`;
    }
    toast(`"${candidate.name}" 위치를 채웠어요`);
  }

  function parseMenuText(text) {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const match = line.match(/^(.*?)[\s:·-]*([\d,]{3,})\s*원?$/);
        if (!match) return { name: line.slice(0, 40), price: null };
        return { name: match[1].trim() || line, price: Number(match[2].replace(/,/g, '')) };
      })
      .slice(0, 8);
  }

  async function saveDraft() {
    const form = els.draftForm;
    const value = (name) => {
      const field = form.querySelector(`[name="${name}"]`);
      return field ? field.value.trim() : '';
    };
    const name = value('name');
    if (!name) {
      toast('가게명을 입력해 주세요');
      form.querySelector('[name="name"]').focus();
      return;
    }
    const latRaw = value('lat');
    const lngRaw = value('lng');
    const payload = {
      name,
      region: value('region') || null,
      address: value('address') || null,
      category: value('category') || '기타',
      menus: parseMenuText(value('menus')),
      summary: value('summary') || null,
      tags: [...state.draftTags],
      station: value('station') || null,
      lat: latRaw ? Number(latRaw) : null,
      lng: lngRaw ? Number(lngRaw) : null,
      source_url: state.draft ? state.draft.source_url : null,
      source_platform: state.draft && state.draft.source_platform !== 'none' ? state.draft.source_platform : null,
      source_text: state.draft && state.draft.source_text ? state.draft.source_text.slice(0, 4000) : null,
    };
    if (payload.lat != null && payload.lng != null) payload.coord_accuracy = state.draftCoordSource || 'manual';

    const button = $('#draftSave');
    button.disabled = true;
    try {
      const saved = await api('/api/places', { method: 'POST', body: payload });
      toast(`"${saved.name}" 땅콩에 담았어요 🥜`);
      els.draftResult.hidden = true;
      els.draftForm.innerHTML = '';
      els.urlInput.value = '';
      els.textInput.value = '';
      state.draft = null;
      await refresh();
      switchView('list');
    } catch (err) {
      toast(err.message);
    } finally {
      button.disabled = false;
    }
  }

  function handleDeepLink() {
    const params = new URLSearchParams(window.location.search);
    const url = params.get('url') || '';
    const text = params.get('text') || '';
    if (!url && !text) return;
    switchView('add');
    els.urlInput.value = url;
    els.textInput.value = text;
    setTimeout(() => runExtract(), 250);
  }

  // ------------------------------------------------------------------ share
  function sharePlaces(scope) {
    if (scope === 'filter') return state.places;
    return state.allPlaces.length ? state.allPlaces : state.places;
  }

  function suggestShareTitle(scope) {
    const [kind, value] = state.filterKey.split(':');
    if (scope === 'filter' && kind === 'tag' && value) return `${value} 코스`;
    if (scope === 'filter' && kind === 'status' && value === 'before') return '가고 싶은 곳 모음';
    const regions = [...new Set(sharePlaces(scope).map((place) => place.region).filter(Boolean))];
    if (regions.length === 1) return `${regions[0]} 코스`;
    return '내 땅콩 지도';
  }

  async function copyText(value) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (err) {
      /* 클립보드 권한이 없으면 아래 예비 방법으로 */
    }
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch (err) {
      return false;
    }
  }

  function readShareForm() {
    return {
      title: $('#shareTitle', els.sheet) ? $('#shareTitle', els.sheet).value : '',
      description: $('#shareDescription', els.sheet) ? $('#shareDescription', els.sheet).value : '',
      includeNotes: Boolean($('#shareNotes', els.sheet) && $('#shareNotes', els.sheet).checked),
    };
  }

  function openShareSheet(scope = 'all') {
    state.share = { scope, title: '', result: null, shares: [] };
    renderShareSheet();
    openSheet();
    loadShareList();
  }

  function renderShareSheet(values = {}) {
    const form = {
      title: values.title !== undefined ? values.title : state.share.title || suggestShareTitle(state.share.scope),
      description: values.description !== undefined ? values.description : '',
      includeNotes: values.includeNotes !== undefined ? values.includeNotes : false,
    };
    state.share.title = form.title;
    const allCount = sharePlaces('all').length;
    const filterCount = state.places.length;
    const scopeLabel = state.filterKey === 'all' ? `지금 목록 ${filterCount}곳` : `지금 목록(${state.filterKey.replace('tag:', '').replace('status:', '')}) ${filterCount}곳`;
    const result = state.share.result;

    els.sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="sheet-top">
        <div>
          <p class="draft-eyebrow">공유</p>
          <h2 class="sheet-title">내 땅콩 지도 공유하기</h2>
        </div>
        <button type="button" class="sheet-close" aria-label="닫기">✕</button>
      </div>
      <div class="share-form">
        <label class="draft-field wide">
          <span>코스 이름</span>
          <input type="text" id="shareTitle" maxlength="60" value="${escapeHtml(form.title)}" placeholder="예) 성수동 데이트 코스" />
        </label>
        <label class="draft-field wide">
          <span>한줄 소개 <span class="opt">선택</span></span>
          <input type="text" id="shareDescription" maxlength="200" value="${escapeHtml(form.description)}" placeholder="예) 성수 골목 카페 3곳과 저녁 코스" />
        </label>
        <div class="draft-field wide">
          <span>공유 범위</span>
          <div class="segmented" id="shareScope">
            <button type="button" data-scope="all" class="${state.share.scope === 'all' ? 'is-on' : ''}">내 땅콩 지도 전체 ${allCount}곳</button>
            <button type="button" data-scope="filter" class="${state.share.scope === 'filter' ? 'is-on' : ''}">${escapeHtml(scopeLabel)}</button>
          </div>
        </div>
        <label class="share-check">
          <input type="checkbox" id="shareNotes" ${form.includeNotes ? 'checked' : ''} />
          <span>내 메모·별점도 함께 공개<em>끄면 가게 이름·메뉴·위치만 나가요. 기본은 비공개예요.</em></span>
        </label>
        <div class="sheet-actions">
          <button type="button" class="btn btn-ghost" id="shareCancel">취소</button>
          <button type="button" class="btn btn-primary" id="shareCreate">땅콩 지도 링크 만들기 🥜</button>
        </div>
      </div>
      <div id="shareResult" ${result ? '' : 'hidden'}></div>
      <div class="sheet-section">
        <span class="sheet-label">내가 만든 공유 링크</span>
        <div id="shareMineList"><p class="share-empty">불러오는 중…</p></div>
      </div>`;

    $('#shareCancel', els.sheet).addEventListener('click', closeSheet);
    $('#shareCreate', els.sheet).addEventListener('click', () => createShare());
    $('#shareScope', els.sheet).addEventListener('click', (event) => {
      const button = event.target.closest('button[data-scope]');
      if (!button || button.dataset.scope === state.share.scope) return;
      const current = readShareForm();
      state.share.scope = button.dataset.scope;
      renderShareSheet(current);
      loadShareList();
    });
    if (result) renderShareResult();
    renderShareList();
  }

  function renderShareResult() {
    const box = $('#shareResult', els.sheet);
    const data = state.share.result;
    if (!box || !data) return;
    box.hidden = false;
    box.innerHTML = `
      <div class="share-link-box">
        <code>${escapeHtml(data.share_url)}</code>
        <button type="button" class="btn btn-ghost btn-sm" id="shareCopy">복사</button>
      </div>
      <div class="sheet-actions">
        <button type="button" class="btn btn-ghost" id="shareOpenPage">미리보기</button>
        <button type="button" class="btn btn-primary" id="shareSend">공유하기</button>
      </div>
      <p class="share-result-note">${data.place_count}곳 · 링크를 붙이면 친구가 통째로 담아요.</p>`;
    $('#shareCopy', els.sheet).addEventListener('click', async () => {
      const ok = await copyText(data.share_url);
      toast(ok ? '공유 링크를 복사했어요' : '주소창의 링크를 복사해 주세요');
    });
    $('#shareOpenPage', els.sheet).addEventListener('click', () => {
      window.open(data.url, '_blank', 'noopener');
    });
    $('#shareSend', els.sheet).addEventListener('click', async () => {
      if (navigator.share) {
        try {
          await navigator.share({ title: data.title, text: `${data.title} · ${data.place_count}곳`, url: data.share_url });
          return;
        } catch (err) {
          return; // 사용자가 공유 시트를 닫은 경우
        }
      }
      const ok = await copyText(data.share_url);
      toast(ok ? '공유 링크를 복사했어요. 붙여넣어 보내세요' : '주소창의 링크를 복사해 주세요');
    });
  }

  async function createShare() {
    const form = readShareForm();
    const title = form.title.trim();
    if (!title) {
      toast('코스 이름을 넣어 주세요');
      $('#shareTitle', els.sheet).focus();
      return;
    }
    const places = sharePlaces(state.share.scope);
    if (!places.length) {
      toast('공유할 장소가 없어요');
      return;
    }
    const payload = {
      title,
      description: form.description.trim() || null,
      include_notes: form.includeNotes,
    };
    if (state.share.scope === 'filter') payload.place_ids = places.map((place) => place.id);

    const button = $('#shareCreate', els.sheet);
    button.disabled = true;
    button.textContent = '만드는 중…';
    try {
      const data = await api('/api/collections', { method: 'POST', body: payload });
      state.share.result = data;
      state.share.title = title;
      renderShareSheet({ title, description: form.description, includeNotes: form.includeNotes });
      toast('땅콩 지도 공유 링크를 만들었어요 ❤️');
    } catch (err) {
      button.disabled = false;
      button.textContent = '땅콩 지도 링크 만들기 🥜';
      toast(err.message);
    }
  }

  async function loadShareList() {
    try {
      const data = await api('/api/collections');
      state.share.shares = data.items || [];
    } catch (err) {
      state.share.shares = [];
    }
    renderShareList();
  }

  function renderShareList() {
    const list = $('#shareMineList', els.sheet);
    if (!list) return;
    const items = state.share.shares || [];
    if (!items.length) {
      list.innerHTML = '<p class="share-empty">아직 만든 링크가 없어요.</p>';
      return;
    }
    list.innerHTML = items
      .map(
        (item) => `<div class="share-item">
          <div class="share-item-body">
            <p class="share-item-title">${escapeHtml(item.title)}</p>
            <p class="share-item-meta">${item.place_count}곳 · 열람 ${item.view_count} · 담김 ${item.clone_count}</p>
          </div>
          <div class="share-item-actions">
            <button type="button" class="btn btn-ghost" data-copy-slug="${escapeHtml(item.slug)}">복사</button>
            <button type="button" class="btn btn-ghost" data-open-slug="${escapeHtml(item.url)}">열기</button>
            <button type="button" class="btn btn-danger" data-delete-slug="${escapeHtml(item.slug)}" data-delete-title="${escapeHtml(item.title)}">폐기</button>
          </div>
        </div>`
      )
      .join('');

    $$('[data-copy-slug]', list).forEach((button) =>
      button.addEventListener('click', async () => {
        const item = state.share.shares.find((entry) => entry.slug === button.dataset.copySlug);
        if (!item) return;
        const ok = await copyText(item.share_url);
        toast(ok ? '공유 링크를 복사했어요' : '주소창의 링크를 복사해 주세요');
      })
    );
    $$('[data-open-slug]', list).forEach((button) =>
      button.addEventListener('click', () => window.open(button.dataset.openSlug, '_blank', 'noopener'))
    );
    $$('[data-delete-slug]', list).forEach((button) =>
      button.addEventListener('click', () => confirmShareDelete(button.dataset.deleteSlug, button.dataset.deleteTitle))
    );
  }

  function confirmShareDelete(slug, title) {
    els.dialogTitle.textContent = `"${title}" 공유를 폐기할까요?`;
    els.dialogBody.textContent = '링크가 바로 열리지 않게 됩니다. 내 땅콩 지도에 담긴 장소는 그대로 남아요.';
    els.dialogBackdrop.hidden = false;
    $('#dialogCancel').onclick = closeDialog;
    $('#dialogConfirm').onclick = async () => {
      const confirm = $('#dialogConfirm');
      confirm.disabled = true;
      try {
        await api(`/api/collections/${encodeURIComponent(slug)}`, { method: 'DELETE' });
        toast('공유 링크를 폐기했어요');
        state.share.shares = state.share.shares.filter((item) => item.slug !== slug);
        renderShareList();
      } catch (err) {
        toast(err.message);
      } finally {
        confirm.disabled = false;
        closeDialog();
      }
    };
  }

  // ------------------------------------------------------------------ sheet
  function openSheet() {
    els.sheetBackdrop.hidden = false;
    els.sheet.hidden = false;
    const close = $('.sheet-close', els.sheet);
    if (close) close.addEventListener('click', closeSheet);
    document.body.style.overflow = 'hidden';
  }

  function closeSheet() {
    els.sheet.hidden = true;
    els.sheetBackdrop.hidden = true;
    els.sheet.innerHTML = '';
    state.selectedId = null;
    state.sheetEditing = false;
    highlightPin(null);
    document.body.style.overflow = '';
  }

  function findPlace(id) {
    return state.allPlaces.find((place) => place.id === id) || state.places.find((place) => place.id === id) || null;
  }

  function openDetail(placeId, placeOverride = null) {
    const place = placeOverride || findPlace(placeId);
    if (!place) return;
    state.selectedId = placeId;
    state.sheetEditing = false;
    highlightPin(placeId);
    renderDetail(place);
    openSheet();
  }

  function highlightPin(placeId) {
    if (state.mapMode !== 'leaflet' || !state.markerLayer) return;
    state.markerLayer.eachLayer((layer) => {
      const el = layer.getElement && layer.getElement();
      if (!el) return;
      el.classList.toggle('is-selected', layer.options.title === (findPlace(placeId) || {}).name);
    });
  }

  function renderDetail(place) {
    const tags = (place.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('');
    const routeLinks = routeLinksFor(place);
    const affiliate = place.affiliate || null;
    const menus = (place.menus || []).length
      ? `<div class="menu-list">${place.menus
          .map(
            (item) =>
              `<div class="menu-item"><span>${escapeHtml(item.name)}</span><span class="price">${item.price == null ? '가격 미정' : formatPrice(item.price)}</span></div>`
          )
          .join('')}</div>`
      : '<p class="coord-hint">등록된 메뉴가 없어요. 수정에서 추가할 수 있어요.</p>';

    const ratingButtons = [1, 2, 3, 4, 5]
      .map(
        (score) =>
          `<button type="button" class="star-btn${score <= (place.rating || 0) ? ' is-on' : ''}" data-rating="${score}" aria-label="${score}점">★</button>`
      )
      .join('');

    els.sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="sheet-top">
        <div>
          <h2 class="sheet-title">${escapeHtml(place.name)}</h2>
          <p class="sheet-sub">
            <span>${escapeHtml(place.region || '지역 미지정')} · ${escapeHtml(place.category)}</span>
            ${place.is_sample ? '<span class="badge badge-sample">샘플</span>' : ''}
            ${place.status === 'visited' ? '<span class="badge badge-visited">다녀온 곳</span>' : ''}
          </p>
        </div>
        <button type="button" class="sheet-close" aria-label="닫기">✕</button>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">내 별점</span>
        <div class="rating-control" id="ratingControl">
          ${ratingButtons}
          <span class="rating-value" id="ratingValue">${place.rating ? `${place.rating}.0` : '평가 전'}</span>
        </div>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">방문 상태</span>
        <div class="segmented" id="statusControl">
          <button type="button" data-status="before" class="${place.status === 'before' ? 'is-on' : ''}">가고 싶은 곳</button>
          <button type="button" data-status="visited" class="${place.status === 'visited' ? 'is-on' : ''}">다녀온 곳</button>
        </div>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">한줄 메모</span>
        <textarea class="sheet-note" id="noteInput" rows="2" placeholder="예) 웨이팅 30분, 오픈런 추천">${escapeHtml(place.note || '')}</textarea>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">대표 메뉴</span>
        ${menus}
      </div>

      ${place.summary ? `<div class="sheet-section"><span class="sheet-label">소개</span><p>${escapeHtml(place.summary)}</p></div>` : ''}

      <div class="sheet-section">
        <span class="sheet-label">태그</span>
        <div class="sheet-tags">${tags || '<span class="coord-hint">태그 없음</span>'}</div>
      </div>

      <div class="sheet-section">
        <span class="sheet-label">위치</span>
        <p class="coord-hint">${escapeHtml(formatCoord(place.lat, place.lng))} · ${
          place.coord_accuracy === 'exact' ? '정확 좌표' : place.coord_accuracy === 'manual' ? '직접 보정' : place.lat != null ? '동네 중심' : '좌표 없음'
        }</p>
        ${place.station ? `<p class="coord-hint">🚇 ${escapeHtml(place.station)}</p>` : ''}
        ${place.source_url ? `<a class="sheet-link" href="${escapeHtml(place.source_url)}" target="_blank" rel="noopener noreferrer">${place.source_platform ? `${escapeHtml(PLATFORM_LABELS[place.source_platform] || '원본')}에서 보기` : '원본 보기'} ↗</a>` : ''}
      </div>

      ${routeLinks ? `<div class="sheet-section">
        <span class="sheet-label">길찾기</span>
        <div class="route-actions">
          <a class="btn btn-ghost route-btn" href="${escapeHtml(routeLinks.kakao.web)}" target="_blank" rel="noopener noreferrer" data-outbound="kakao_route">🗺️ 카카오맵 길찾기</a>
          <a class="btn btn-ghost route-btn" href="${escapeHtml(routeLinks.naver.web)}" target="_blank" rel="noopener noreferrer" data-outbound="naver_route">🧭 네이버지도 길찾기</a>
        </div>
      </div>` : ''}

      ${affiliate ? `<a class="affiliate-row" href="${escapeHtml(affiliate.url)}" target="_blank" rel="sponsored noopener noreferrer" data-outbound="affiliate_booking">
        <span class="affiliate-text">${escapeHtml(affiliate.label)}</span>
        <span class="badge badge-sponsored">${escapeHtml(affiliate.disclosure || '제휴')}</span>
        <span class="affiliate-arrow" aria-hidden="true">↗</span>
      </a>` : ''}

      <div class="sheet-actions">
        <button type="button" class="btn btn-ghost" id="btnEditPlace">수정</button>
        <button type="button" class="btn btn-danger" id="btnDeletePlace">삭제</button>
      </div>`;

    bindDetail(place);
  }

  function bindDetail(place) {
    $$('#ratingControl .star-btn', els.sheet).forEach((button) =>
      button.addEventListener('click', () => {
        const score = Number(button.dataset.rating);
        const next = place.rating === score ? 0 : score;
        patchPlace(place.id, { rating: next }).catch((err) => toast(err.message));
      })
    );

    $$('#statusControl button', els.sheet).forEach((button) =>
      button.addEventListener('click', () => {
        if (button.dataset.status === place.status) return;
        patchPlace(place.id, { status: button.dataset.status }).catch((err) => toast(err.message));
      })
    );

    const noteInput = $('#noteInput', els.sheet);
    if (noteInput) {
      noteInput.addEventListener('blur', () => {
        const value = noteInput.value.trim();
        if (value === (place.note || '')) return;
        patchPlace(place.id, { note: value || null }, { quiet: true })
          .then(() => toast('메모를 저장했어요'))
          .catch((err) => toast(err.message));
      });
    }

    $('#btnEditPlace', els.sheet).addEventListener('click', () => renderEditForm(place));
    $('#btnDeletePlace', els.sheet).addEventListener('click', () => confirmDelete(place));

    // 길찾기·제휴 링크 클릭은 익명 카운터로만 기록한다(이동은 막지 않는다).
    $$('[data-outbound]', els.sheet).forEach((link) =>
      link.addEventListener('click', () => trackOutbound(place.id, link.dataset.outbound))
    );
  }

  async function patchPlace(id, changes, options = {}) {
    const updated = await api(`/api/places/${id}`, { method: 'PATCH', body: changes });
    mergePlace(updated);
    if (!options.quiet) toast('저장했어요');
    if (state.selectedId === id && !state.sheetEditing) renderDetail(updated);
    return updated;
  }

  function mergePlace(updated) {
    ['allPlaces', 'places'].forEach((key) => {
      const index = state[key].findIndex((place) => place.id === updated.id);
      if (index >= 0) state[key][index] = updated;
    });
    renderList();
    renderMapPlaces();
  }

  function renderEditForm(place) {
    state.sheetEditing = true;
    const editableMenus = place.menu_source ? [] : (place.menus || []);
    const menuText = editableMenus
      .map((item) => (item.price == null ? item.name : `${item.name} ${Number(item.price).toLocaleString('ko-KR')}원`))
      .join('\n');
    els.sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="sheet-top">
        <div><h2 class="sheet-title">정보 수정</h2><p class="sheet-sub">저장한 내용을 직접 고칠 수 있어요.</p></div>
        <button type="button" class="sheet-close" aria-label="닫기">✕</button>
      </div>
      <div class="sheet-edit-grid">
        <label class="draft-field wide"><span>가게명</span><input type="text" id="editName" value="${escapeHtml(place.name)}" /></label>
        <label class="draft-field"><span>지역</span><input type="text" id="editRegion" value="${escapeHtml(place.region || '')}" /></label>
        <label class="draft-field"><span>카테고리</span>
          <select id="editCategory">
            ${['맛집', '카페', '술집', '쇼핑', '숙소', '기타'].map((category) => `<option value="${category}"${category === place.category ? ' selected' : ''}>${category}</option>`).join('')}
          </select>
        </label>
        <label class="draft-field wide"><span>대표 메뉴</span><textarea id="editMenus" rows="3">${escapeHtml(menuText)}</textarea></label>
        <label class="draft-field wide"><span>한줄 소개</span><textarea id="editSummary" rows="2">${escapeHtml(place.summary || '')}</textarea></label>
        <label class="draft-field wide"><span>가까운 역</span><input type="text" id="editStation" value="${escapeHtml(place.station || '')}" placeholder="예) 2호선 성수역 3번 출구" /></label>
      </div>
      <div class="sheet-actions">
        <button type="button" class="btn btn-ghost" id="btnEditCancel">취소</button>
        <button type="button" class="btn btn-primary" id="btnEditSave">저장</button>
      </div>`;
    $('.sheet-close', els.sheet).addEventListener('click', closeSheet);
    $('#btnEditCancel', els.sheet).addEventListener('click', () => { state.sheetEditing = false; renderDetail(place); });
    $('#btnEditSave', els.sheet).addEventListener('click', async () => {
      const name = $('#editName', els.sheet).value.trim();
      const editedMenus = $('#editMenus', els.sheet).value.trim();
      if (!name) { toast('가게명을 입력해 주세요'); return; }
      const button = $('#btnEditSave', els.sheet);
      button.disabled = true;
      try {
        const updated = await api(`/api/places/${place.id}`, {
          method: 'PATCH',
          body: {
            name,
            region: $('#editRegion', els.sheet).value.trim() || null,
            category: $('#editCategory', els.sheet).value,
            ...(!place.menu_source || editedMenus ? { menus: parseMenuText(editedMenus) } : {}),
            summary: $('#editSummary', els.sheet).value.trim() || null,
            station: $('#editStation', els.sheet).value.trim() || null,
          },
        });
        mergePlace(updated);
        state.sheetEditing = false;
        toast('수정했어요');
        renderDetail(updated);
      } catch (err) {
        toast(err.message);
      } finally {
        button.disabled = false;
      }
    });
  }

  function confirmDelete(place) {
    els.dialogTitle.textContent = `"${place.name}" 지울까요?`;
    els.dialogBody.textContent = '담아 둔 메모와 별점도 함께 사라져요.';
    els.dialogBackdrop.hidden = false;
    const close = () => closeDialog();
    const cancel = $('#dialogCancel');
    const confirm = $('#dialogConfirm');
    cancel.onclick = close;
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        await api(`/api/places/${place.id}`, { method: 'DELETE' });
        state.allPlaces = state.allPlaces.filter((item) => item.id !== place.id);
        state.places = state.places.filter((item) => item.id !== place.id);
        closeDialog();
        closeSheet();
        renderList();
        renderMapPlaces();
        if (state.meta) {
          state.meta.stats.total = Math.max(0, state.meta.stats.total - 1);
          els.placeCount.textContent = `${state.meta.stats.total}곳`;
        }
        toast('삭제했어요');
      } catch (err) {
        toast(err.message);
      } finally {
        confirm.disabled = false;
      }
    };
  }

  function closeDialog() {
    els.dialogBackdrop.hidden = true;
    $('#dialogConfirm').disabled = false;
  }
})();
