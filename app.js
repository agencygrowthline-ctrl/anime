/**
 * AniVerse — app.js
 * Jikan API v4 integration with rate-limit queue, skeleton loading,
 * search debounce, and full card/page rendering logic.
 */

'use strict';

/* ── Constants ──────────────────────────────────────────────── */
const BASE_URL = 'https://api.jikan.moe/v4';
const RATE_LIMIT_MS = 350; // ~3 req/s safety margin

/* ── Jikan Request Queue ────────────────────────────────────── */
const queue = {
  _q: [],
  _running: false,
  _lastCall: 0,

  add(fn) {
    return new Promise((resolve, reject) => {
      this._q.push({ fn, resolve, reject });
      this._flush();
    });
  },

  async _flush() {
    if (this._running) return;
    this._running = true;

    while (this._q.length > 0) {
      const now = Date.now();
      const wait = Math.max(0, this._lastCall + RATE_LIMIT_MS - now);
      if (wait > 0) await delay(wait);

      const item = this._q.shift();
      this._lastCall = Date.now();
      try {
        const result = await item.fn();
        item.resolve(result);
      } catch (err) {
        item.reject(err);
      }
    }

    this._running = false;
  }
};

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * Core fetch wrapper with retry on 429
 */
async function apiFetch(endpoint, params = {}) {
  const url = new URL(BASE_URL + endpoint);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, v);
  });

  return queue.add(async () => {
    let attempts = 0;
    while (attempts < 3) {
      try {
        const res = await fetch(url.toString());
        if (res.status === 429) {
          await delay(1500 * (attempts + 1));
          attempts++;
          continue;
        }
        if (!res.ok) throw new Error(`API error ${res.status}: ${url}`);
        return await res.json();
      } catch (err) {
        attempts++;
        if (attempts >= 3) throw err;
        await delay(800 * attempts);
      }
    }
  });
}

/* ── API Functions ──────────────────────────────────────────── */

/** Fetch currently airing anime (trending proxy) */
async function fetchTrending(limit = 20) {
  const data = await apiFetch('/top/anime', { filter: 'airing', limit });
  return data.data || [];
}

/** Fetch top-rated anime */
async function fetchTopAnime(page = 1, limit = 24) {
  const data = await apiFetch('/top/anime', { filter: 'bypopularity', page, limit });
  return { items: data.data || [], pagination: data.pagination || {} };
}

/** Fetch current season anime */
async function fetchSeasonalAnime(limit = 24, page = 1) {
  const data = await apiFetch('/seasons/now', { limit, page });
  return { items: data.data || [], pagination: data.pagination || {} };
}

/** Search anime by query + optional filters */
async function searchAnime({ query = '', genres = '', type = '', status = '', rating = '', page = 1, limit = 24, order_by = 'popularity', sort = 'asc' } = {}) {
  const data = await apiFetch('/anime', {
    q: query,
    genres,
    type,
    status,
    rating,
    page,
    limit,
    order_by,
    sort,
    sfw: true
  });
  return { items: data.data || [], pagination: data.pagination || {} };
}

/** Fetch anime detail by MAL ID */
async function fetchAnimeDetail(id) {
  const data = await apiFetch(`/anime/${id}/full`);
  return data.data || null;
}

/** Fetch anime characters */
async function fetchAnimeCharacters(id) {
  const data = await apiFetch(`/anime/${id}/characters`);
  return data.data || [];
}

/** Fetch anime recommendations */
async function fetchAnimeRecommendations(id) {
  const data = await apiFetch(`/anime/${id}/recommendations`);
  return data.data || [];
}

/** Fetch genre list */
async function fetchGenres() {
  const data = await apiFetch('/genres/anime');
  return data.data || [];
}

/** Fetch a single anime by id (lightweight) */
async function fetchAnimeById(id) {
  const data = await apiFetch(`/anime/${id}`);
  return data.data || null;
}

/* ── Debounce ───────────────────────────────────────────────── */
function debounce(fn, wait = 400) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), wait);
  };
}

/* ── URL Params helpers ─────────────────────────────────────── */
const urlParams = {
  get(key) {
    return new URLSearchParams(window.location.search).get(key);
  },
  set(params) {
    const sp = new URLSearchParams(window.location.search);
    Object.entries(params).forEach(([k, v]) => {
      if (v !== null && v !== undefined && v !== '') sp.set(k, v);
      else sp.delete(k);
    });
    const newUrl = `${window.location.pathname}?${sp.toString()}`;
    window.history.pushState({}, '', newUrl);
  }
};

/* ── Skeleton helpers ───────────────────────────────────────── */
function createSkeletonCards(count = 8, size = 'normal') {
  return Array.from({ length: count }, () => {
    const el = document.createElement('div');
    el.className = 'skeleton-card';
    el.innerHTML = `
      <div class="skeleton-img"></div>
      <div class="skeleton-body">
        <div class="skeleton skeleton-line w-full"></div>
        <div class="skeleton skeleton-line w-3-4"></div>
        <div class="skeleton skeleton-line w-1-2"></div>
      </div>`;
    return el;
  });
}

function showSkeletons(container, count = 8) {
  container.innerHTML = '';
  createSkeletonCards(count).forEach(s => container.appendChild(s));
}

/* ── Card Renderer ──────────────────────────────────────────── */
function renderCard(anime, options = {}) {
  const { lazy = true } = options;

  const title = anime.title_english || anime.title || 'Unknown Title';
  const score = anime.score ? anime.score.toFixed(1) : 'N/A';
  const episodes = anime.episodes ? `${anime.episodes} eps` : (anime.type === 'Movie' ? 'Movie' : '?? eps');
  const type = anime.type || '';
  const year = anime.aired?.prop?.from?.year || anime.year || '';
  const genres = (anime.genres || []).slice(0, 3).map(g => g.name);
  const image = anime.images?.webp?.image_url || anime.images?.jpg?.image_url || 'https://via.placeholder.com/225x320?text=No+Image';
  const id = anime.mal_id;

  const statusMap = {
    'Currently Airing': 'airing',
    'Finished Airing': 'finished',
    'Not yet aired': 'upcoming'
  };
  const statusClass = statusMap[anime.status] || 'finished';

  const card = document.createElement('div');
  card.className = 'card';
  card.setAttribute('data-id', id);
  card.setAttribute('role', 'article');
  card.setAttribute('aria-label', title);

  card.innerHTML = `
    <div class="card-img-wrapper">
      <img
        ${lazy ? 'loading="lazy"' : ''}
        src="${image}"
        alt="${escapeHtml(title)}"
        onerror="this.src='https://via.placeholder.com/225x320/161827/8b5cf6?text=No+Image'"
      />
      ${score !== 'N/A' ? `
      <div class="card-rating">
        <svg viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
        ${score}
      </div>` : ''}
      <div class="card-eps">${episodes}</div>
      <div class="card-overlay">
        <div class="card-overlay-genres">
          ${genres.map(g => `<span class="tag">${escapeHtml(g)}</span>`).join('')}
        </div>
        <a href="anime.html?id=${id}" class="btn-watch">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polygon points="5 3 19 12 5 21 5 3"/></svg>
          View Details
        </a>
      </div>
    </div>
    <div class="card-body">
      <div class="card-title">${escapeHtml(title)}</div>
      <div class="card-meta">
        <span>${type}</span>
        ${year ? `<span class="dot-sep">${year}</span>` : ''}
      </div>
    </div>`;

  card.addEventListener('click', e => {
    if (!e.target.closest('a')) {
      window.location.href = `anime.html?id=${id}`;
    }
  });

  return card;
}

/* ── Genre emoji map ────────────────────────────────────────── */
const GENRE_EMOJI = {
  'Action': '⚔️', 'Adventure': '🗺️', 'Comedy': '😂', 'Drama': '🎭',
  'Fantasy': '🧙', 'Horror': '👻', 'Mystery': '🔍', 'Romance': '💕',
  'Sci-Fi': '🚀', 'Slice of Life': '☕', 'Sports': '⚽', 'Supernatural': '✨',
  'Thriller': '🔪', 'Mecha': '🤖', 'Music': '🎵', 'Psychological': '🧠',
  'School': '🏫', 'Martial Arts': '🥋', 'Magic': '🪄', 'Military': '🪖',
  'Historical': '📜', 'Isekai': '🌀', 'Demons': '😈', 'Vampire': '🧛',
  'Ecchi': '💋', 'Harem': '💝', 'Josei': '👩', 'Seinen': '👨',
  'Shounen': '👦', 'Shoujo': '👧', 'Space': '🌌', 'Game': '🎮',
  'Parody': '🤡', 'Police': '👮', 'Racing': '🏎️'
};

/* ── Pagination renderer ────────────────────────────────────── */
function renderPagination(container, { currentPage, lastPage, onChange }) {
  container.innerHTML = '';

  if (lastPage <= 1) return;

  const maxVisible = 5;
  let start = Math.max(1, currentPage - Math.floor(maxVisible / 2));
  let end = Math.min(lastPage, start + maxVisible - 1);
  if (end - start + 1 < maxVisible) start = Math.max(1, end - maxVisible + 1);

  const createBtn = (label, page, disabled = false, active = false, isIcon = false) => {
    const btn = document.createElement('button');
    btn.className = 'page-btn' + (active ? ' active' : '');
    btn.disabled = disabled;
    btn.innerHTML = label;
    if (!disabled) btn.addEventListener('click', () => onChange(page));
    return btn;
  };

  // Prev
  container.appendChild(createBtn(
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>`,
    currentPage - 1,
    currentPage <= 1
  ));

  if (start > 1) {
    container.appendChild(createBtn('1', 1));
    if (start > 2) {
      const dots = document.createElement('span');
      dots.className = 'page-btn';
      dots.textContent = '…';
      dots.style.cursor = 'default';
      container.appendChild(dots);
    }
  }

  for (let p = start; p <= end; p++) {
    container.appendChild(createBtn(p, p, false, p === currentPage));
  }

  if (end < lastPage) {
    if (end < lastPage - 1) {
      const dots = document.createElement('span');
      dots.className = 'page-btn';
      dots.textContent = '…';
      dots.style.cursor = 'default';
      container.appendChild(dots);
    }
    container.appendChild(createBtn(lastPage, lastPage));
  }

  // Next
  container.appendChild(createBtn(
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>`,
    currentPage + 1,
    currentPage >= lastPage
  ));
}

/* ── Toast notifications ────────────────────────────────────── */
function showToast(message, type = 'info', duration = 3000) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16">
      ${type === 'error'
        ? '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>'
        : '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'}
    </svg>
    ${escapeHtml(message)}`;
  container.appendChild(toast);
  setTimeout(() => { toast.style.opacity = '0'; toast.style.transform = 'translateX(20px)'; toast.style.transition = '0.3s'; setTimeout(() => toast.remove(), 300); }, duration);
}

/* ── Escape HTML ────────────────────────────────────────────── */
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ── Navbar search (shared) ─────────────────────────────────── */
function initNavSearch() {
  const input = document.getElementById('nav-search-input');
  const suggestionsBox = document.getElementById('search-suggestions');
  if (!input || !suggestionsBox) return;

  const doSearch = debounce(async (q) => {
    if (q.length < 2) { suggestionsBox.innerHTML = ''; suggestionsBox.classList.remove('open'); return; }

    try {
      const { items } = await searchAnime({ query: q, limit: 6 });
      if (!items.length) { suggestionsBox.classList.remove('open'); return; }

      suggestionsBox.innerHTML = items.map(a => {
        const title = escapeHtml(a.title_english || a.title);
        const img = a.images?.jpg?.small_image_url || a.images?.jpg?.image_url || '';
        const score = a.score ? `★ ${a.score}` : '';
        const type = a.type || '';
        return `<a href="anime.html?id=${a.mal_id}" class="suggestion-item">
          <img src="${img}" alt="" loading="lazy" onerror="this.style.display='none'">
          <div>
            <div class="sug-title">${title}</div>
            <div class="sug-meta">${[type, score].filter(Boolean).join(' · ')}</div>
          </div>
        </a>`;
      }).join('');
      suggestionsBox.classList.add('open');
    } catch (err) {
      console.error('Search error', err);
    }
  }, 400);

  input.addEventListener('input', e => doSearch(e.target.value.trim()));

  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && input.value.trim()) {
      window.location.href = `browse.html?q=${encodeURIComponent(input.value.trim())}`;
    }
    if (e.key === 'Escape') {
      suggestionsBox.classList.remove('open');
    }
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.nav-search')) {
      suggestionsBox.classList.remove('open');
    }
  });
}

/* ── Mobile nav hamburger (shared) ─────────────────────────── */
function initMobileNav() {
  const hamburger = document.getElementById('nav-hamburger');
  const drawer = document.getElementById('nav-drawer');
  if (!hamburger || !drawer) return;

  hamburger.addEventListener('click', () => {
    const open = drawer.classList.toggle('open');
    hamburger.setAttribute('aria-expanded', open);
    const spans = hamburger.querySelectorAll('span');
    if (open) {
      spans[0].style.transform = 'rotate(45deg) translate(5px, 5px)';
      spans[1].style.opacity = '0';
      spans[2].style.transform = 'rotate(-45deg) translate(5px, -5px)';
    } else {
      spans.forEach(s => { s.style.transform = ''; s.style.opacity = ''; });
    }
  });
}

/* ── Active nav link ────────────────────────────────────────── */
function setActiveNavLink() {
  const path = window.location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav-link').forEach(link => {
    const href = link.getAttribute('href') || '';
    const match = href.split('/').pop();
    link.classList.toggle('active', match === path || (path === '' && match === 'index.html'));
  });
}

/* ── Index page ─────────────────────────────────────────────── */
async function initIndexPage() {
  setActiveNavLink();
  initNavSearch();
  initMobileNav();

  // Load hero (pick from top anime)
  loadHero();

  // Trending strip
  const trendingContainer = document.getElementById('trending-strip');
  if (trendingContainer) {
    showSkeletons(trendingContainer, 12);
    try {
      const items = await fetchTrending(20);
      trendingContainer.innerHTML = '';
      items.forEach(a => trendingContainer.appendChild(renderCard(a)));
    } catch (e) {
      trendingContainer.innerHTML = '<p class="text-muted" style="padding:16px">Failed to load trending anime.</p>';
    }
  }

  // Top Rated grid
  const topRatedContainer = document.getElementById('top-rated-grid');
  if (topRatedContainer) {
    showSkeletons(topRatedContainer, 8);
    try {
      const { items } = await fetchTopAnime(1, 8);
      topRatedContainer.innerHTML = '';
      items.forEach(a => topRatedContainer.appendChild(renderCard(a)));
    } catch (e) {
      topRatedContainer.innerHTML = '<p class="text-muted" style="padding:16px">Failed to load top anime.</p>';
    }
  }

  // Seasonal grid
  const seasonalContainer = document.getElementById('seasonal-grid');
  if (seasonalContainer) {
    showSkeletons(seasonalContainer, 8);
    try {
      const { items } = await fetchSeasonalAnime(8);
      seasonalContainer.innerHTML = '';
      items.slice(0, 8).forEach(a => seasonalContainer.appendChild(renderCard(a)));
    } catch (e) {
      seasonalContainer.innerHTML = '<p class="text-muted" style="padding:16px">Failed to load seasonal anime.</p>';
    }
  }

  // Genres
  const genreContainer = document.getElementById('genre-grid');
  if (genreContainer) {
    try {
      const genres = await fetchGenres();
      genreContainer.innerHTML = '';
      const popular = genres.slice(0, 30);
      popular.forEach(g => {
        const tag = document.createElement('a');
        tag.href = `browse.html?genre=${g.mal_id}&genre_name=${encodeURIComponent(g.name)}`;
        tag.className = 'genre-tag';
        const emoji = GENRE_EMOJI[g.name] || '🎬';
        tag.innerHTML = `<span class="genre-emoji">${emoji}</span>${escapeHtml(g.name)}`;
        genreContainer.appendChild(tag);
      });
    } catch (e) {
      console.error('Genre load error', e);
    }
  }
}

async function loadHero() {
  const heroTitle    = document.getElementById('hero-title');
  const heroBg       = document.getElementById('hero-bg-img');
  const heroSynopsis = document.getElementById('hero-synopsis');
  const heroScore    = document.getElementById('hero-score');
  const heroEps      = document.getElementById('hero-eps');
  const heroType     = document.getElementById('hero-type');
  const heroBtn      = document.getElementById('hero-btn');
  if (!heroTitle) return;

  try {
    const items = await fetchTrending(10);
    if (!items.length) return;
    const anime = items[Math.floor(Math.random() * Math.min(5, items.length))];

    const title = anime.title_english || anime.title;
    const bg = anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '';

    if (heroBg) heroBg.src = bg;
    heroTitle.textContent = title;
    if (heroSynopsis) heroSynopsis.textContent = anime.synopsis ? anime.synopsis.replace(/\[Written by.*?\]/g, '').trim() : '';
    if (heroScore) heroScore.textContent = anime.score ? `★ ${anime.score}` : '—';
    if (heroEps) heroEps.textContent = anime.episodes ? `${anime.episodes} Episodes` : anime.type === 'Movie' ? 'Movie' : 'Ongoing';
    if (heroType) heroType.textContent = anime.type || '';
    if (heroBtn) heroBtn.href = `anime.html?id=${anime.mal_id}`;
  } catch (e) {
    console.error('Hero load error', e);
  }
}

/* ── Browse page ────────────────────────────────────────────── */
async function initBrowsePage() {
  setActiveNavLink();
  initNavSearch();
  initMobileNav();

  const grid         = document.getElementById('browse-grid');
  const pagination   = document.getElementById('pagination');
  const resultsCount = document.getElementById('results-count');
  const activeFiltersEl = document.getElementById('active-filters');

  if (!grid) return;

  // Populate genre select
  try {
    const genres = await fetchGenres();
    const genreSelect = document.getElementById('filter-genre');
    if (genreSelect) {
      genres.forEach(g => {
        const opt = document.createElement('option');
        opt.value = g.mal_id;
        opt.textContent = g.name;
        genreSelect.appendChild(opt);
      });
    }
  } catch (e) { /* non-fatal */ }

  // Read URL state
  let state = {
    query:     urlParams.get('q') || '',
    genre:     urlParams.get('genre') || '',
    genreName: urlParams.get('genre_name') || '',
    type:      urlParams.get('type') || '',
    status:    urlParams.get('status') || '',
    rating:    urlParams.get('rating') || '',
    page:      parseInt(urlParams.get('page') || '1', 10),
    order_by:  urlParams.get('order_by') || 'popularity',
    sort:      urlParams.get('sort') || 'asc'
  };

  // Sync form controls to state
  const syncFormToState = () => {
    const qs    = document.getElementById('filter-query');
    const gs    = document.getElementById('filter-genre');
    const ts    = document.getElementById('filter-type');
    const ss    = document.getElementById('filter-status');
    const rs    = document.getElementById('filter-rating');
    const obs   = document.getElementById('filter-order');
    if (qs)  qs.value  = state.query;
    if (gs)  gs.value  = state.genre;
    if (ts)  ts.value  = state.type;
    if (ss)  ss.value  = state.status;
    if (rs)  rs.value  = state.rating;
    if (obs) obs.value = state.order_by;

    // Also sync navbar search
    const navInput = document.getElementById('nav-search-input');
    if (navInput && state.query) navInput.value = state.query;
  };

  // Show active filter chips
  const renderActiveFilters = () => {
    if (!activeFiltersEl) return;
    const chips = [];

    if (state.query) chips.push({ label: `"${state.query}"`, key: 'query' });
    if (state.genreName) chips.push({ label: state.genreName, key: 'genre' });
    if (state.type) chips.push({ label: state.type, key: 'type' });
    if (state.status) chips.push({ label: state.status, key: 'status' });
    if (state.rating) chips.push({ label: state.rating, key: 'rating' });

    activeFiltersEl.innerHTML = chips.map(c => `
      <span class="filter-chip" data-key="${c.key}">
        ${escapeHtml(c.label)}
        <button aria-label="Remove filter">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </span>`).join('');

    activeFiltersEl.querySelectorAll('.filter-chip button').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.closest('.filter-chip').dataset.key;
        state[key] = '';
        if (key === 'genre') state.genreName = '';
        state.page = 1;
        syncFormToState();
        renderActiveFilters();
        loadResults();
        urlParams.set({ [key]: null, genre_name: key === 'genre' ? null : undefined, page: 1 });
      });
    });
  };

  const loadResults = async () => {
    showSkeletons(grid, 24);
    if (resultsCount) resultsCount.textContent = 'Loading…';

    try {
      const { items, pagination: pg } = await searchAnime({
        query:    state.query,
        genres:   state.genre,
        type:     state.type,
        status:   state.status,
        rating:   state.rating,
        page:     state.page,
        limit:    24,
        order_by: state.order_by,
        sort:     state.sort
      });

      grid.innerHTML = '';

      if (!items.length) {
        grid.innerHTML = `
          <div class="empty-state" style="grid-column:1/-1">
            <div class="empty-icon">🔍</div>
            <h3>No results found</h3>
            <p>Try adjusting your search or filters.</p>
          </div>`;
        if (resultsCount) resultsCount.textContent = '0 results';
        if (pagination) pagination.innerHTML = '';
        return;
      }

      items.forEach(a => grid.appendChild(renderCard(a)));

      const total = pg.items?.total || items.length;
      if (resultsCount) resultsCount.textContent = `${total.toLocaleString()} results`;

      if (pagination) {
        renderPagination(pagination, {
          currentPage: state.page,
          lastPage: pg.last_visible_page || 1,
          onChange: (p) => {
            state.page = p;
            urlParams.set({ page: p });
            loadResults();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        });
      }
    } catch (e) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-icon">⚠️</div><h3>Failed to load</h3><p>${escapeHtml(e.message)}</p></div>`;
      showToast('Failed to fetch anime. Please try again.', 'error');
    }
  };

  // Bind filter controls
  const bindFilters = () => {
    const qs  = document.getElementById('filter-query');
    const gs  = document.getElementById('filter-genre');
    const ts  = document.getElementById('filter-type');
    const ss  = document.getElementById('filter-status');
    const rs  = document.getElementById('filter-rating');
    const obs = document.getElementById('filter-order');
    const applyBtn = document.getElementById('filter-apply');
    const resetBtn = document.getElementById('filter-reset');

    const applyFilters = () => {
      state.query     = qs?.value.trim() || '';
      state.genre     = gs?.value || '';
      state.genreName = gs?.options[gs.selectedIndex]?.text || '';
      state.type      = ts?.value || '';
      state.status    = ss?.value || '';
      state.rating    = rs?.value || '';
      state.order_by  = obs?.value || 'popularity';
      state.page = 1;

      if (state.genre === '') state.genreName = '';

      urlParams.set({
        q:          state.query || null,
        genre:      state.genre || null,
        genre_name: state.genreName || null,
        type:       state.type || null,
        status:     state.status || null,
        rating:     state.rating || null,
        order_by:   state.order_by,
        page:       1
      });

      renderActiveFilters();
      loadResults();
    };

    if (applyBtn) applyBtn.addEventListener('click', applyFilters);

    if (resetBtn) resetBtn.addEventListener('click', () => {
      state = { query: '', genre: '', genreName: '', type: '', status: '', rating: '', page: 1, order_by: 'popularity', sort: 'asc' };
      syncFormToState();
      renderActiveFilters();
      urlParams.set({ q: null, genre: null, genre_name: null, type: null, status: null, rating: null, order_by: null, page: null });
      loadResults();
    });

    // Search on Enter key
    if (qs) {
      qs.addEventListener('keydown', e => { if (e.key === 'Enter') applyFilters(); });
    }

    const debouncedApply = debounce(applyFilters, 600);
    if (qs) qs.addEventListener('input', debouncedApply);
  };

  syncFormToState();
  renderActiveFilters();
  bindFilters();
  loadResults();
}

/* ── Anime Detail page ──────────────────────────────────────── */
async function initDetailPage() {
  setActiveNavLink();
  initNavSearch();
  initMobileNav();

  const id = urlParams.get('id');
  if (!id) {
    document.body.innerHTML = '<div class="container" style="padding:80px 0;text-align:center"><h2>No anime ID provided</h2><a href="index.html" class="btn btn-primary" style="margin-top:16px;display:inline-flex">Go Home</a></div>';
    return;
  }

  // Show loading skeletons in all sections
  const setLoading = (selector) => {
    const el = document.querySelector(selector);
    if (el) el.innerHTML = '<div class="loading-wrap"><div class="spinner"></div></div>';
  };

  try {
    const [anime, characters] = await Promise.all([
      fetchAnimeDetail(id),
      fetchAnimeCharacters(id)
    ]);

    if (!anime) throw new Error('Anime not found');

    // ── Hero ──
    const bgImg = document.getElementById('detail-bg-img');
    const posterImg = document.getElementById('detail-poster-img');
    const titleEl = document.getElementById('detail-title');
    const titleNativeEl = document.getElementById('detail-title-native');
    const badgesEl = document.getElementById('detail-badges');
    const genresEl = document.getElementById('detail-genres');
    const synopsisEl = document.getElementById('detail-synopsis');
    const synopsisToggle = document.getElementById('synopsis-toggle');
    const detailActions = document.getElementById('detail-actions');

    const bgSrc = anime.images?.jpg?.large_image_url || anime.images?.jpg?.image_url || '';
    const posterSrc = anime.images?.webp?.image_url || anime.images?.jpg?.image_url || bgSrc;

    if (bgImg) bgImg.src = bgSrc;
    if (posterImg) { posterImg.src = posterSrc; posterImg.alt = anime.title; }

    const title = anime.title_english || anime.title;
    if (titleEl) titleEl.textContent = title;
    document.title = `${title} — AniVerse`;

    if (titleNativeEl && anime.title_japanese) titleNativeEl.textContent = anime.title_japanese;

    // Badges
    if (badgesEl) {
      const statusClass = { 'Currently Airing': 'airing', 'Finished Airing': 'finished', 'Not yet aired': 'upcoming' }[anime.status] || 'finished';
      badgesEl.innerHTML = `
        ${anime.score ? `<span class="badge badge-score"><svg viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>${anime.score}</span>` : ''}
        ${anime.rank ? `<span class="badge badge-rank">#${anime.rank} Rank</span>` : ''}
        ${anime.episodes ? `<span class="badge badge-eps">${anime.episodes} Episodes</span>` : anime.type === 'Movie' ? '<span class="badge badge-eps">Movie</span>' : ''}
        ${anime.status ? `<span class="badge badge-status-${statusClass}">${escapeHtml(anime.status)}</span>` : ''}
        ${anime.rating ? `<span class="badge" style="background:rgba(148,163,184,0.1);border:1px solid rgba(148,163,184,0.2);color:var(--text-muted)">${escapeHtml(anime.rating)}</span>` : ''}
      `;
    }

    // Genres
    if (genresEl) {
      const allGenres = [...(anime.genres || []), ...(anime.themes || []), ...(anime.demographics || [])];
      genresEl.innerHTML = allGenres.map(g =>
        `<a href="browse.html?genre=${g.mal_id}&genre_name=${encodeURIComponent(g.name)}" class="detail-genre-tag">${escapeHtml(g.name)}</a>`
      ).join('');
    }

    // Synopsis
    if (synopsisEl) {
      const text = anime.synopsis ? anime.synopsis.replace(/\[Written by.*?\]/g, '').trim() : 'No synopsis available.';
      synopsisEl.textContent = text;

      if (synopsisToggle && text.length > 300) {
        synopsisEl.classList.add('collapsed');
        synopsisToggle.style.display = 'inline-flex';
        let expanded = false;
        synopsisToggle.addEventListener('click', () => {
          expanded = !expanded;
          synopsisEl.classList.toggle('collapsed', !expanded);
          synopsisToggle.innerHTML = expanded
            ? `Show less <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="18 15 12 9 6 15"/></svg>`
            : `Show more <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><polyline points="6 9 12 15 18 9"/></svg>`;
        });
      }
    }

    // Actions
    if (detailActions) {
      const malUrl = `https://myanimelist.net/anime/${anime.mal_id}`;
      detailActions.innerHTML = `
        <a href="${malUrl}" target="_blank" rel="noopener" class="btn btn-primary">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
          View on MAL
        </a>
        <button class="btn btn-secondary" onclick="navigator.share ? navigator.share({title:'${escapeHtml(title)}',url:window.location.href}) : copyToClipboard(window.location.href)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
          Share
        </button>`;
    }

    // ── Stats sidebar ──
    const statsBody = document.getElementById('stats-body');
    if (statsBody) {
      const fmt = v => v ? v.toLocaleString() : '—';
      const stats = [
        ['Type', anime.type],
        ['Episodes', anime.episodes || (anime.type === 'Movie' ? '1' : '?')],
        ['Duration', anime.duration],
        ['Status', anime.status],
        ['Aired', anime.aired?.string],
        ['Season', anime.season ? `${capitalize(anime.season)} ${anime.year}` : null],
        ['Studio', anime.studios?.map(s => s.name).join(', ')],
        ['Source', anime.source],
        ['Rank', anime.rank ? `#${anime.rank}` : null],
        ['Popularity', anime.popularity ? `#${anime.popularity}` : null],
        ['Members', fmt(anime.members)],
        ['Favorites', fmt(anime.favorites)],
      ];

      statsBody.innerHTML = stats
        .filter(([, v]) => v)
        .map(([k, v]) => `
          <div class="stats-row">
            <span class="stats-label">${escapeHtml(k)}</span>
            <span class="stats-value">${escapeHtml(String(v))}</span>
          </div>`).join('');
    }

    // ── Characters ──
    const charsGrid = document.getElementById('chars-grid');
    if (charsGrid) {
      if (characters.length) {
        charsGrid.innerHTML = '';
        const mainChars = characters
          .filter(c => c.role === 'Main' || c.role === 'Supporting')
          .sort((a, b) => (b.favorites || 0) - (a.favorites || 0))
          .slice(0, 16);

        mainChars.forEach(({ character, role, voice_actors }) => {
          const vaName = voice_actors?.find(v => v.language === 'Japanese')?.person?.name || '';
          const card = document.createElement('div');
          card.className = 'char-card';
          const img = character.images?.jpg?.image_url || character.images?.webp?.image_url || '';
          card.innerHTML = `
            <img class="char-img" src="${img}" alt="${escapeHtml(character.name)}" loading="lazy" onerror="this.src='https://via.placeholder.com/48x60/161827/8b5cf6?text=?'">
            <div class="char-info">
              <div class="char-name">${escapeHtml(character.name)}</div>
              <div class="char-role">${escapeHtml(role)}</div>
              ${vaName ? `<div style="font-size:0.72rem;color:var(--text-faint);margin-top:2px">${escapeHtml(vaName)}</div>` : ''}
            </div>`;
          charsGrid.appendChild(card);
        });

        if (!mainChars.length) charsGrid.innerHTML = '<p class="text-muted">No character data available.</p>';
      } else {
        charsGrid.innerHTML = '<p class="text-muted">No character data available.</p>';
      }
    }

    // ── Related anime ──
    const relatedGrid = document.getElementById('related-grid');
    if (relatedGrid && anime.relations) {
      const relatedIds = [];
      anime.relations.forEach(rel => {
        rel.entry?.forEach(entry => {
          if (entry.type === 'anime') relatedIds.push({ id: entry.mal_id, relation: rel.relation });
        });
      });

      if (relatedIds.length > 0) {
        showSkeletons(relatedGrid, Math.min(relatedIds.length, 8));
        const limited = relatedIds.slice(0, 8);

        const relatedItems = await Promise.allSettled(
          limited.map(({ id }) => fetchAnimeById(id))
        );

        relatedGrid.innerHTML = '';
        relatedItems.forEach((result, i) => {
          if (result.status === 'fulfilled' && result.value) {
            const card = renderCard(result.value);
            // Add relation badge
            const rel = limited[i].relation;
            const badge = document.createElement('div');
            badge.style.cssText = 'position:absolute;bottom:8px;left:8px;right:8px;background:rgba(0,0,0,0.8);border-radius:4px;padding:3px 6px;font-size:0.65rem;font-weight:600;color:var(--accent3);text-align:center;z-index:1';
            badge.textContent = rel;
            card.querySelector('.card-img-wrapper').appendChild(badge);
            relatedGrid.appendChild(card);
          }
        });

        if (!relatedGrid.children.length) {
          relatedGrid.innerHTML = '<p class="text-muted">No related anime found.</p>';
        }
      } else {
        relatedGrid.innerHTML = '<p class="text-muted">No related anime.</p>';
      }
    }

    // ── Trailer embed ──
    const trailerSection = document.getElementById('trailer-embed');
    if (trailerSection && anime.trailer?.embed_url) {
      const url = anime.trailer.embed_url;
      trailerSection.innerHTML = `
        <div style="position:relative;padding-bottom:56.25%;height:0;border-radius:var(--radius);overflow:hidden;background:var(--surface-2)">
          <iframe
            src="${url}&autoplay=0"
            style="position:absolute;inset:0;width:100%;height:100%;border:none"
            allowfullscreen
            loading="lazy"
            title="Trailer for ${escapeHtml(title)}"
          ></iframe>
        </div>`;
    } else if (trailerSection) {
      const parent = trailerSection.closest('.detail-section');
      if (parent) parent.style.display = 'none';
    }

  } catch (e) {
    console.error('Detail page error', e);
    const hero = document.querySelector('.detail-hero-content');
    if (hero) hero.innerHTML = `<div style="padding:40px"><h2 style="color:var(--red)">Failed to load anime</h2><p class="text-muted" style="margin-top:8px">${escapeHtml(e.message)}</p><a href="browse.html" class="btn btn-primary" style="margin-top:16px;display:inline-flex">Browse Anime</a></div>`;
    showToast('Failed to load anime details.', 'error');
  }
}

/* ── Seasonal page section init ─────────────────────────────── */
async function initSeasonalPage() {
  setActiveNavLink();
  initNavSearch();
  initMobileNav();

  const grid       = document.getElementById('seasonal-browse-grid');
  const pagination = document.getElementById('seasonal-pagination');
  if (!grid) return;

  let page = parseInt(urlParams.get('page') || '1', 10);

  const load = async (p) => {
    showSkeletons(grid, 24);
    try {
      const { items, pagination: pg } = await fetchSeasonalAnime(24, p);
      grid.innerHTML = '';
      items.forEach(a => grid.appendChild(renderCard(a)));

      if (pagination) {
        renderPagination(pagination, {
          currentPage: p,
          lastPage: pg.last_visible_page || 1,
          onChange: (np) => { page = np; urlParams.set({ page: np }); load(np); window.scrollTo({ top: 0, behavior: 'smooth' }); }
        });
      }
    } catch (e) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-icon">⚠️</div><h3>Failed to load</h3></div>`;
    }
  };

  load(page);
}

/* ── Top Anime page section init ────────────────────────────── */
async function initTopPage() {
  setActiveNavLink();
  initNavSearch();
  initMobileNav();

  const grid       = document.getElementById('top-browse-grid');
  const pagination = document.getElementById('top-pagination');
  if (!grid) return;

  let page = parseInt(urlParams.get('page') || '1', 10);

  const load = async (p) => {
    showSkeletons(grid, 24);
    try {
      const { items, pagination: pg } = await fetchTopAnime(p, 24);
      grid.innerHTML = '';
      items.forEach(a => grid.appendChild(renderCard(a)));

      if (pagination) {
        renderPagination(pagination, {
          currentPage: p,
          lastPage: pg.last_visible_page || 1,
          onChange: (np) => { page = np; urlParams.set({ page: np }); load(np); window.scrollTo({ top: 0, behavior: 'smooth' }); }
        });
      }
    } catch (e) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1"><div class="empty-icon">⚠️</div><h3>Failed to load</h3></div>`;
    }
  };

  load(page);
}

/* ── Utilities ──────────────────────────────────────────────── */
function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

function copyToClipboard(text) {
  navigator.clipboard.writeText(text).then(() => showToast('Link copied!', 'success'));
}

window.copyToClipboard = copyToClipboard;

/* ── Router — determine which init to run ───────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  const path = window.location.pathname.split('/').pop() || 'index.html';

  if (path === 'index.html' || path === '') initIndexPage();
  else if (path === 'browse.html') initBrowsePage();
  else if (path === 'anime.html') initDetailPage();
  else if (path === 'seasonal.html') initSeasonalPage();
  else if (path === 'top.html') initTopPage();
  else {
    // fallback: run shared nav init
    setActiveNavLink();
    initNavSearch();
    initMobileNav();
  }
});
