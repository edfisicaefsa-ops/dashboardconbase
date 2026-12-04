import { fbLoginWithEmail, fbLoginWithGoogle, fbLogout, fbSendPasswordReset, fbCall } from './firebase-api.js';
const SESSION_KEY = 'efsa_session_v1';
const BRANDING_KEY = 'efsa_branding_v1';
const PAGE_SIZE_30 = 30;
const ALLOWED_SHIELD_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_SHIELD_RAW_BYTES = 5 * 1024 * 1024;
const MAX_SHIELD_CELL_CHARS = 46000;
const CHAPERO_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
const DEFAULT_RECOVERY_MSG = 'Si desea recuperar su contraseña comunicarse con la Div. Estudios.';

const state = {
  session: null,
  bootstrap: null,
  activeTab: null,
  activeReportSubtab: 'promocionales',
  selectedMissingGrade: 'P1_N1',
  studentStatusFilter: 'Todos',
  reportPage: 1,
  studentPage: 1,
  selectedChaperoAulaId: '',
  selectedAttendanceAulaId: '',
  selectedGradesAulaId: '',
  bedelDraft: [],
  cache: {
    users: [],
    classrooms: [],
    subjects: [],
    students: [],
    assignments: [],
    coordinators: [],
    config: {},
    reports: null,
    attendanceOverview: null
  },
  profSelection: {
    idAula: '',
    idMateria: '',
    subject: null,
    meta: null,
    grades: []
  }
};

let pendingRequests = 0;

function setUiBlocked(blocked, text = 'Procesando solicitud...') {
  if (blocked) {
    pendingRequests += 1;
  } else {
    pendingRequests = Math.max(0, pendingRequests - 1);
  }
  const el = document.getElementById('global-blocker');
  const txt = document.getElementById('global-blocker-text');
  if (!el) return;
  if (pendingRequests > 0) {
    if (txt) txt.textContent = text;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  document.getElementById('login-form').addEventListener('submit', onLoginSubmit);
  const gBtn = document.getElementById('btn-google-login');
  if (gBtn) gBtn.addEventListener('click', onGoogleLogin);
  document.getElementById('btn-forgot-password').addEventListener('click', openForgotPasswordModal);
  document.getElementById('btn-change-password').addEventListener('click', () => switchTab('prof-password'));
  document.getElementById('btn-logout').addEventListener('click', logout);
  document.getElementById('btn-close-modal').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', e => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  loadCachedBranding();
  refreshPublicBranding();

  const saved = sessionStorage.getItem(SESSION_KEY);
  if (saved) {
    try {
      state.session = JSON.parse(saved);
      await enterApp();
    } catch (err) {
      logout();
      if (err && err.message) {
        showToast(err.message, 'error');
      }
    }
  }
});

function showToast(msg, type = 'info') {
  const wrap = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function openModal(title, htmlContent, opts = {}) {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  backdrop.classList.toggle('translucent-backdrop', Boolean(opts.translucent));
  card.classList.toggle('translucent-card', Boolean(opts.translucent));
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = htmlContent;
  backdrop.classList.remove('hidden');
}

function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  const card = document.getElementById('modal-card');
  backdrop.classList.add('hidden');
  backdrop.classList.remove('translucent-backdrop');
  card.classList.remove('translucent-card');
  document.getElementById('modal-body').innerHTML = '';
}

async function apiPost(action, payload = {}, opts = {}) {
  const showBlocker = opts.block !== false;
  if (showBlocker) setUiBlocked(true, opts.blockerText || 'Comunicando con Firebase...');
  try {
    return await fbCall(action, payload, state.session);
  } finally {
    if (showBlocker) setUiBlocked(false);
  }
}

/* =========================================================================
 * MARCA INSTITUCIONAL Y ESCUDO SIEMPRE VISIBLE
 * ========================================================================= */

function getInstitutionName(cfg = {}) {
  const raw = String(cfg.Nombre_Instituto || '').trim();
  return (raw || 'Escuela de Suboficiales').slice(0, 80);
}

function getRecoveryMessage(cfg = {}) {
  const raw = String(cfg.Mensaje_Recuperacion || '').trim();
  return raw || DEFAULT_RECOVERY_MSG;
}

function persistBranding(cfg = {}) {
  try {
    const payload = {
      Nombre_Instituto: getInstitutionName(cfg),
      Escudo: String(cfg.Escudo || '').trim(),
      Mensaje_Recuperacion: getRecoveryMessage(cfg)
    };
    localStorage.setItem(BRANDING_KEY, JSON.stringify(payload));
  } catch (_) {}
}

function loadCachedBranding() {
  try {
    const raw = localStorage.getItem(BRANDING_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state.cache.config = Object.assign({}, state.cache.config, parsed);
    }
  } catch (_) {}
  applyBrandingUI(state.cache.config || {});
}

async function refreshPublicBranding() {
  try {
    const pub = await apiPost('getPublicBranding', {}, { block: false });
    if (pub) {
      state.cache.config = Object.assign({}, state.cache.config, pub);
      persistBranding(state.cache.config);
      applyBrandingUI(state.cache.config);
    }
  } catch (_) {}
}

function applyShieldImage(imgEl, escudoData) {
  if (!imgEl) return;
  const src = String(escudoData || '').trim();
  if (!src) {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
    return;
  }
  imgEl.onerror = () => {
    imgEl.removeAttribute('src');
    imgEl.classList.add('hidden');
  };
  imgEl.onload = () => {
    imgEl.classList.remove('hidden');
  };
  imgEl.src = src;
  if (imgEl.complete && imgEl.naturalWidth > 0) {
    imgEl.classList.remove('hidden');
  }
}

function applyBrandingUI(cfg = {}) {
  const nombre = getInstitutionName(cfg);
  const escudo = String(cfg.Escudo || '').trim();

  document.title = `Gestión Académica · ${nombre}`;

  const loginInst = document.getElementById('login-instituto');
  if (loginInst) loginInst.textContent = nombre;
  applyShieldImage(document.getElementById('login-escudo'), escudo);

  const topInst = document.getElementById('topbar-instituto');
  if (topInst) topInst.textContent = nombre;
  applyShieldImage(document.getElementById('topbar-escudo'), escudo);
}

function formatNowDateTime() {
  return new Date().toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function getTodayDateInputValue() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/* =========================================================================
 * AUTENTICACIÓN, POPUP TRANSPARENTE DE RECUPERACIÓN Y SHELL
 * ========================================================================= */

async function onLoginSubmit(e) {
  e.preventDefault();
  const btn = document.getElementById('btn-login');
  btn.disabled = true;
  setUiBlocked(true, 'Iniciando sesión...');
  try {
    const usuario = document.getElementById('login-usuario').value.trim();
    const password = document.getElementById('login-password').value;
    const data = await fbLoginWithEmail(usuario, password);
    state.session = data.user;
    state.cache.config = Object.assign({}, state.cache.config, data.config || {});
    persistBranding(state.cache.config);
    applyBrandingUI(state.cache.config);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(data.user));
    await enterApp();
    showToast('Bienvenido, ' + data.user.Nombre + ' ' + data.user.Apellido, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setUiBlocked(false);
    btn.disabled = false;
  }
}

async function onGoogleLogin() {
  const btn = document.getElementById('btn-google-login');
  if (btn) btn.disabled = true;
  setUiBlocked(true, 'Conectando con Google...');
  try {
    const data = await fbLoginWithGoogle();
    state.session = data.user;
    state.cache.config = Object.assign({}, state.cache.config, data.config || {});
    persistBranding(state.cache.config);
    applyBrandingUI(state.cache.config);
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(data.user));
    await enterApp();
    showToast('Bienvenido, ' + data.user.Nombre + ' ' + data.user.Apellido, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    setUiBlocked(false);
    if (btn) btn.disabled = false;
  }
}

function openForgotPasswordModal() {
  const msg = getRecoveryMessage(state.cache.config);
  openModal(
    'Recuperar Contraseña',
    `<p style="margin:0; font-size:15px; line-height:1.5;">${escapeHtml(msg)}</p>`,
    { translucent: true }
  );
}

function logout() {
  fbLogout().catch(() => {});
  state.session = null;
  state.bedelDraft = [];
  state.selectedAttendanceAulaId = '';
  state.selectedGradesAulaId = '';
  sessionStorage.removeItem(SESSION_KEY);
  document.getElementById('btn-change-password').classList.add('hidden');
  document.getElementById('app-shell').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
  document.getElementById('login-form').reset();
  applyBrandingUI(state.cache.config || {});
}

async function enterApp() {
  const u = state.session;
  if (!u) {
    logout();
    return;
  }

  const boot = await apiPost('getBootstrap', {}, { blockerText: 'Cargando datos del sistema...' });

  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');

  const rol = String(u.Rol || '').toLowerCase();
  const isAdmin = rol === 'admin';
  const isBedel = rol === 'bedel';

  document.getElementById('topbar-user').textContent = `${u.Apellido}, ${u.Nombre} (LP ${u.LP}) · ${rol.toUpperCase()}`;

  const btnChangePwd = document.getElementById('btn-change-password');
  if (isAdmin) {
    btnChangePwd.classList.add('hidden');
  } else {
    btnChangePwd.classList.remove('hidden');
  }

  state.bootstrap = boot;
  state.cache.config = boot.config || {};
  state.cache.classrooms = boot.classrooms || [];
  state.cache.subjects = boot.subjects || [];
  state.cache.assignments = boot.assignments || [];
  persistBranding(state.cache.config);
  applyBrandingUI(state.cache.config);

  const isClosed = String(state.cache.config.Plataforma_Cerrada || 'NO').toUpperCase() === 'SI';
  const lockBanner = document.getElementById('lock-banner');
  if (isClosed && !isAdmin && !isBedel) {
    lockBanner.classList.remove('hidden');
  } else {
    lockBanner.classList.add('hidden');
  }

  document.getElementById('admin-nav').classList.add('hidden');
  document.getElementById('prof-nav').classList.add('hidden');

  if (isBedel) {
    switchTab('bedel-presentismo');
  } else if (isAdmin) {
    switchTab('home');
  } else {
    switchTab('prof-notas');
  }
}

function switchTab(tabName) {
  state.activeTab = tabName;
  state.reportPage = 1;
  state.studentPage = 1;
  if (tabName !== 'chapero') {
    state.selectedChaperoAulaId = '';
  }
  if (tabName !== 'presentismo') {
    state.selectedAttendanceAulaId = '';
  }
  if (tabName !== 'prof-notas') {
    state.selectedGradesAulaId = '';
  }
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  renderCurrentTab();
}

function renderSectionHeader(sectionTitle, opts = {}) {
  const isAdmin = state.session && String(state.session.Rol || '').toLowerCase() === 'admin';
  const backButtonHtml = opts.backAction
    ? `<button type="button" class="btn btn-secondary btn-sm" id="${escapeAttr(opts.backId || 'btn-sec-back')}" style="white-space:nowrap; flex-shrink:0;">← ${escapeHtml(opts.backLabel || 'Volver')}</button>`
    : isAdmin
      ? `<button type="button" class="btn btn-secondary btn-sm" data-go-home="true" style="white-space:nowrap; flex-shrink:0;">← Volver al inicio</button>`
      : '';

  return `
    <div class="card" style="display:flex; justify-content:space-between; align-items:center; gap:12px;">
      <div class="card-title" style="margin:0; min-width:0;">${escapeHtml(sectionTitle)}</div>
      ${backButtonHtml}
    </div>
  `;
}

function bindBackToHomeButtons(container) {
  container.querySelectorAll('[data-go-home]').forEach(btn => {
    btn.addEventListener('click', () => switchTab('home'));
  });
}

async function renderCurrentTab() {
  const main = document.getElementById('main-content');
  main.innerHTML = '<div class="card">Cargando...</div>';

  try {
    switch (state.activeTab) {
      case 'home': return renderAdminHomeTab(main);
      case 'usuarios': return await renderUsersTab(main);
      case 'profesores': return await renderProfessorsAdminTab(main);
      case 'alumnos': return await renderStudentsTab(main);
      case 'asignaciones': return await renderAssignmentsTab(main);
      case 'coordinadores': return await renderCoordinatorsTab(main);
      case 'aulas': return await renderClassroomsTab(main);
      case 'materias': return await renderSubjectsTab(main);
      case 'presentismo': return await renderPresentismoAdminTab(main);
      case 'bedel-presentismo': return await renderBedelWorkspaceTab(main);
      case 'chapero': return await renderChaperoTab(main);
      case 'prof-notas': return await renderGradesTab(main);
      case 'prof-password': return renderProfessorChangePasswordTab(main);
      case 'reportes': return await renderReportsTab(main);
      case 'config': return await renderConfigTab(main);
      case 'exportar-aulas': return await renderExportClassroomsTab(main);
    }
  } catch (err) {
    main.innerHTML = `${renderSectionHeader('Error')}<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    bindBackToHomeButtons(main);
    showToast(err.message, 'error');
  }
}

function renderAdminHomeTab(main) {
  const inst = getInstitutionName(state.cache.config);
  const ciclo = state.cache.config.Ciclo_Lectivo || new Date().getFullYear();

  const sections = [
    { tab: 'usuarios', title: '1. Usuarios', desc: 'Altas, bajas, correos, teléfonos y credenciales (admin, profesor, bedel)' },
    { tab: 'profesores', title: '2. Profesores', desc: 'Buscar por apellido, ver designaciones y horarios en el Chapero' },
    { tab: 'alumnos', title: '3. Alumnos', desc: 'Altas/bajas, filtros, carga masiva y detalle con profesor' },
    { tab: 'asignaciones', title: '4. Asignaciones', desc: 'Vincular profesor, aula y materia' },
    { tab: 'aulas', title: '5. Aulas', desc: 'Gestión de divisiones y especialidades' },
    { tab: 'materias', title: '6. Materias', desc: 'Asignaturas, régimen, promoción, coordinador y docentes por aula' },
    { tab: 'reportes', title: '7. Reportes', desc: 'Promocionales, aplazados, mérito, dragoneantes, faltantes y bajas' },
    { tab: 'config', title: '8. Configuración', desc: 'Escudo, horarios, recuperación, exportar actas por aula y blanqueo' },
    { tab: 'chapero', title: '9. Chapero', desc: 'Horarios semanales por aula y exportación PDF' },
    { tab: 'prof-notas', title: '10. Carga de Calificaciones', desc: 'Seleccionar aula y materia, cargar notas, FINAL y exportar planillas' },
    { tab: 'presentismo', title: '11. Presentismo', desc: 'Ausencias por aula, bedel/sub-bedel e informe por fecha' },
    { tab: 'coordinadores', title: '12. Coordinadores', desc: 'Asignar coordinadores por materia y ver designaciones en aulas' }
  ];

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('Inicio · Panel de Administración')}
      <div class="card">
        <div class="card-title" style="margin:0">${escapeHtml(inst)}</div>
        <div class="item-meta">Ciclo Lectivo ${escapeHtml(ciclo)} · Elegí una sección para comenzar</div>
      </div>
      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px;">
        ${sections.map(s => `
          <button type="button" class="card stack-sm home-card-btn" data-home-nav="${escapeAttr(s.tab)}">
            <div class="item-title">${escapeHtml(s.title)}</div>
            <div class="item-meta">${escapeHtml(s.desc)}</div>
          </button>
        `).join('')}
      </div>
    </div>
  `;

  bindBackToHomeButtons(main);
  main.querySelectorAll('[data-home-nav]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.homeNav));
  });
}

function renderProfessorChangePasswordTab(main) {
  const rol = String((state.session && state.session.Rol) || '').toLowerCase();
  const backTab = rol === 'bedel' ? 'bedel-presentismo' : 'prof-notas';
  const backLabel = rol === 'bedel' ? 'Volver a Presentismo' : 'Volver a Carga de calificaciones';

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('Cambiar Contraseña', {
        backAction: true,
        backId: 'btn-back-to-prof-grades',
        backLabel
      })}
      <form id="prof-change-pwd-form" class="card stack-md" style="max-width:460px;">
        <div class="card-title">Actualizar mi contraseña</div>
        <div class="field">
          <label for="pwd-current">Contraseña actual</label>
          <input id="pwd-current" type="password" required autocomplete="current-password" />
        </div>
        <div class="field">
          <label for="pwd-next">Nueva contraseña</label>
          <input id="pwd-next" type="password" minlength="4" required autocomplete="new-password" />
        </div>
        <div class="field">
          <label for="pwd-confirm">Confirmar nueva contraseña</label>
          <input id="pwd-confirm" type="password" minlength="4" required autocomplete="new-password" />
        </div>
        <button type="submit" class="btn btn-primary" id="btn-submit-change-pwd">Guardar nueva contraseña</button>
      </form>
    </div>
  `;

  document.getElementById('btn-back-to-prof-grades').addEventListener('click', () => switchTab(backTab));

  document.getElementById('prof-change-pwd-form').addEventListener('submit', async e => {
    e.preventDefault();
    const cur = document.getElementById('pwd-current').value;
    const next = document.getElementById('pwd-next').value;
    const conf = document.getElementById('pwd-confirm').value;
    if (next !== conf) {
      showToast('La nueva contraseña y su confirmación no coinciden.', 'error');
      return;
    }
    const btn = document.getElementById('btn-submit-change-pwd');
    btn.disabled = true;
    try {
      await apiPost('changeOwnPassword', { currentPassword: cur, newPassword: next }, { blockerText: 'Actualizando contraseña...' });
      e.target.reset();
      showToast('Contraseña actualizada con éxito.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

function sortByApellidoNombre(a, b) {
  const apeA = String(a.Apellido || '').trim().toLowerCase();
  const apeB = String(b.Apellido || '').trim().toLowerCase();
  if (apeA !== apeB) return apeA.localeCompare(apeB, 'es');
  const nomA = String(a.Nombre || '').trim().toLowerCase();
  const nomB = String(b.Nombre || '').trim().toLowerCase();
  return nomA.localeCompare(nomB, 'es');
}

function paginateArray(items, page, pageSize = PAGE_SIZE_30) {
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const slice = items.slice(start, start + pageSize);
  return { slice, page: safePage, totalPages, totalItems, start };
}

function renderPaginationControls(idPrefix, page, totalPages, totalItems) {
  if (totalItems <= PAGE_SIZE_30) return '';
  const nums = [];
  for (let p = 1; p <= totalPages; p++) {
    nums.push(`<button type="button" class="subtab-btn ${p === page ? 'active' : ''}" data-pg-num="${p}">${p}</button>`);
  }
  return `
    <div id="${idPrefix}" class="pagination-bar">
      <div class="item-meta">Página ${page} de ${totalPages} (${totalItems} registros · máx. ${PAGE_SIZE_30}/pág.)</div>
      <div class="row-gap">
        <button type="button" class="btn btn-secondary btn-sm" data-pg-prev="1" ${page <= 1 ? 'disabled' : ''}>←</button>
        ${nums.join('')}
        <button type="button" class="btn btn-secondary btn-sm" data-pg-next="1" ${page >= totalPages ? 'disabled' : ''}>→</button>
      </div>
    </div>
  `;
}

function bindPaginationControls(container, currentPage, totalPages, onPageChange) {
  const prev = container.querySelector('[data-pg-prev]');
  const next = container.querySelector('[data-pg-next]');
  if (prev) prev.addEventListener('click', () => onPageChange(Math.max(1, currentPage - 1)));
  if (next) next.addEventListener('click', () => onPageChange(Math.min(totalPages, currentPage + 1)));
  container.querySelectorAll('[data-pg-num]').forEach(btn => {
    btn.addEventListener('click', () => onPageChange(Number(btn.dataset.pgNum)));
  });
}

function formatMultilineCellHtml(val) {
  const str = String(val === undefined || val === null ? '' : val);
  return escapeHtml(str).replace(/\n/g, '<br/>');
}

function formatMultilineCellExcel(val) {
  const str = String(val === undefined || val === null ? '' : val);
  return escapeHtml(str).replace(/\n/g, '<br style="mso-data-placement:same-cell;" />');
}

/* =========================================================================
 * 1. USUARIOS
 * ========================================================================= */

async function renderUsersTab(main) {
  const users = (await apiPost('listUsers')).sort(sortByApellidoNombre);
  state.cache.users = users;

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('1. Usuarios y Credenciales')}
      <div class="row-gap">
        <button type="button" class="btn btn-primary" id="btn-new-user">+ Nuevo Usuario</button>
      </div>
      <div id="users-list" class="stack-sm">
        ${users.map(u => `
          <div class="list-item">
            <div class="item-main">
              <div class="item-title">${escapeHtml(u.Apellido)}, ${escapeHtml(u.Nombre)} · LP ${escapeHtml(u.LP)}</div>
              <div class="item-meta">Usuario: <strong>${escapeHtml(u.Usuario)}</strong> · Rol: <strong>${escapeHtml(u.Rol)}</strong>${u.Email ? ` · Correo: ${escapeHtml(u.Email)}` : ' · Sin correo'}${u.Telefono ? ` · Teléfono: ${escapeHtml(u.Telefono)}` : ''}</div>
            </div>
            <div class="row-gap">
              <span class="badge ${u.Activo === 'SI' ? 'badge-ok' : 'badge-bad'}">${u.Activo === 'SI' ? 'Activo' : 'Inactivo'}</span>
              <button type="button" class="btn btn-secondary btn-sm" data-edit-user="${escapeAttr(u.LP)}">Editar</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  bindBackToHomeButtons(main);
  document.getElementById('btn-new-user').addEventListener('click', () => openUserForm(null));
  main.querySelectorAll('[data-edit-user]').forEach(btn => {
    btn.addEventListener('click', () => {
      const found = state.cache.users.find(x => x.LP === btn.dataset.editUser);
      openUserForm(found || null);
    });
  });
}

function openUserForm(user) {
  const isEdit = Boolean(user);
  openModal(isEdit ? `Editar Usuario (${user.LP})` : 'Nuevo Usuario', `
    <form id="user-form" class="stack-md">
      <div class="field">
        <label>LP (Legajo / Identificador)</label>
        <input name="LP" required value="${escapeAttr(user ? user.LP : '')}" />
      </div>
      <div class="row-gap">
        <div class="field">
          <label>Nombre</label>
          <input name="Nombre" required value="${escapeAttr(user ? user.Nombre : '')}" />
        </div>
        <div class="field">
          <label>Apellido</label>
          <input name="Apellido" required value="${escapeAttr(user ? user.Apellido : '')}" />
        </div>
      </div>
      <div class="row-gap">
        <div class="field">
          <label>Usuario (login)</label>
          <input name="Usuario" required value="${escapeAttr(user ? user.Usuario : '')}" />
        </div>
        <div class="field">
          <label>Correo Electrónico (obligatorio para Firebase)</label>
          <input name="Email" type="email" required value="${escapeAttr(user ? (user.Email || '') : '')}" placeholder="usuario@institucion.edu.ar" />
        </div>
        <div class="field">
          <label>Teléfono</label>
          <input name="Telefono" type="tel" value="${escapeAttr(user ? (user.Telefono || '') : '')}" placeholder="Ej. 11 5555-5555" />
        </div>
      </div>
      <div class="row-gap">
        ${isEdit ? '' : `
        <div class="field">
          <label>Contraseña inicial (mín. 6 car. o vacío si usa Google)</label>
          <input name="Password" type="text" minlength="6" value="Estudios" placeholder="Opcional si entra con Google" />
        </div>`}
        <div class="field">
          <label>Rol</label>
          <select name="Rol">
            <option value="profesor" ${user && user.Rol === 'profesor' ? 'selected' : ''}>profesor</option>
            <option value="bedel" ${user && user.Rol === 'bedel' ? 'selected' : ''}>bedel</option>
            <option value="admin" ${user && user.Rol === 'admin' ? 'selected' : ''}>admin</option>
          </select>
        </div>
        <div class="field">
          <label>Estado</label>
          <select name="Activo">
            <option value="SI" ${!user || user.Activo === 'SI' ? 'selected' : ''}>SI (Activo)</option>
            <option value="NO" ${user && user.Activo === 'NO' ? 'selected' : ''}>NO (Inactivo)</option>
          </select>
        </div>
      </div>
      <div class="row-gap">
        <button type="submit" class="btn btn-primary" id="btn-save-user">Guardar</button>
        ${isEdit ? `<button type="button" class="btn btn-secondary" id="btn-reset-user-pwd">Enviar enlace de recuperación</button>` : ''}
        ${isEdit ? `<button type="button" class="btn btn-danger" id="btn-del-user">Eliminar</button>` : ''}
      </div>
    </form>
  `);

  document.getElementById('user-form').addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-user');
    saveBtn.disabled = true;
    const fd = new FormData(e.target);
    const payload = {
      originalLp: isEdit ? user.LP : '',
      user: Object.fromEntries(fd.entries())
    };
    try {
      await apiPost('saveUser', payload, { blockerText: 'Guardando usuario...' });
      closeModal();
      showToast('Usuario guardado.', 'success');
      renderCurrentTab();
    } catch (err) {
      showToast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });

  const resetPwdBtn = document.getElementById('btn-reset-user-pwd');
  if (resetPwdBtn) {
    resetPwdBtn.addEventListener('click', async () => {
      const emailInput = document.querySelector('#user-form input[name="Email"]');
      const targetEmail = (emailInput ? emailInput.value : (user.Email || '')).trim();
      if (!targetEmail) {
        showToast('El usuario no tiene un correo electrónico cargado.', 'error');
        return;
      }
      resetPwdBtn.disabled = true;
      setUiBlocked(true, 'Enviando enlace de recuperación...');
      try {
        await fbSendPasswordReset(targetEmail);
        showToast(`Enlace de recuperación enviado a ${targetEmail}.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setUiBlocked(false);
        resetPwdBtn.disabled = false;
      }
    });
  }

  const delBtn = document.getElementById('btn-del-user');
  if (delBtn) {
    delBtn.addEventListener('click', async () => {
      delBtn.disabled = true;
      try {
        await apiPost('deleteUser', { LP: user.LP }, { blockerText: 'Eliminando usuario...' });
        closeModal();
        showToast('Usuario eliminado.', 'success');
        renderCurrentTab();
      } catch (err) {
        showToast(err.message, 'error');
        delBtn.disabled = false;
      }
    });
  }
}

/* =========================================================================
 * 2. PROFESORES
 * ========================================================================= */

async function renderProfessorsAdminTab(main) {
  const [users, assignments, classrooms, subjects] = await Promise.all([
    apiPost('listUsers', {}, { block: false }),
    apiPost('listAssignments', {}, { block: false }),
    apiPost('listClassrooms', {}, { block: false }),
    apiPost('listSubjects', {}, { block: false })
  ]);

  state.cache.users = users;

  const aulaMap = {};
  classrooms.forEach(c => { aulaMap[c.ID_Aula] = c; });
  const matMap = {};
  subjects.forEach(m => { matMap[m.ID_Materia] = m; });

  const profs = users
    .filter(u => String(u.Rol || '').toLowerCase() === 'profesor')
    .sort(sortByApellidoNombre);

  const getDesignationsForProf = lp => {
    return assignments
      .filter(a => a.LP_Profesor === lp)
      .map(a => {
        const c = aulaMap[a.ID_Aula];
        const m = matMap[a.ID_Materia];
        return {
          ID_Asignacion: a.ID_Asignacion,
          ID_Aula: a.ID_Aula,
          Nombre_Aula: c ? c.Nombre_Aula : a.ID_Aula,
          Especialidad: c ? c.Especialidad : '',
          ID_Materia: a.ID_Materia,
          Nombre_Materia: m ? m.Nombre_Materia : a.ID_Materia,
          Regimen: m ? m.Regimen : '',
          Horarios_Chapero: a.Horarios_Chapero || '-'
        };
      });
  };

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('2. Profesores y Aulas Asignadas')}
      <div class="card">
        <div class="field">
          <label for="filter-prof-apellido">Buscar profesor por apellido</label>
          <input id="filter-prof-apellido" type="text" placeholder="Escribí un apellido..." />
        </div>
      </div>
      <div id="profs-list" class="stack-sm"></div>
    </div>
  `;

  bindBackToHomeButtons(main);

  const paintProfs = () => {
    const q = document.getElementById('filter-prof-apellido').value.trim().toLowerCase();
    const filtered = profs.filter(p => !q || String(p.Apellido || '').toLowerCase().includes(q));
    const listEl = document.getElementById('profs-list');

    listEl.innerHTML = filtered.map(p => `
      <div class="list-item clickable" data-open-prof="${escapeAttr(p.LP)}">
        <div class="item-main">
          <div class="item-title">${escapeHtml(p.Apellido)}, ${escapeHtml(p.Nombre)} · LP ${escapeHtml(p.LP)}</div>
          <div class="item-meta">Usuario: <strong>${escapeHtml(p.Usuario)}</strong>${p.Email ? ` · Correo: ${escapeHtml(p.Email)}` : ' · Sin correo'}${p.Telefono ? ` · Teléfono: ${escapeHtml(p.Telefono)}` : ' · Sin teléfono'}</div>
        </div>
        <div class="row-gap">
          <span class="badge ${p.Activo === 'SI' ? 'badge-ok' : 'badge-bad'}">${p.Activo === 'SI' ? 'Activo' : 'Inactivo'}</span>
          <button type="button" class="btn btn-secondary btn-sm" data-edit-prof="${escapeAttr(p.LP)}">Editar</button>
        </div>
      </div>
    `).join('') || '<div class="card">No se encontraron profesores con ese apellido.</div>';

    listEl.querySelectorAll('[data-edit-prof]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const found = state.cache.users.find(x => x.LP === btn.dataset.editProf);
        if (found) openUserForm(found);
      });
    });

    listEl.querySelectorAll('[data-open-prof]').forEach(row => {
      row.addEventListener('click', e => {
        if (e.target.closest('[data-edit-prof]')) return;
        const prof = profs.find(x => x.LP === row.dataset.openProf);
        if (!prof) return;
        const desigs = getDesignationsForProf(prof.LP);
        openProfessorDesignationsModal(prof, desigs);
      });
    });
  };

  document.getElementById('filter-prof-apellido').addEventListener('input', paintProfs);
  paintProfs();
}

function openProfessorDesignationsModal(prof, desigs) {
  const headers = ['ID Asignación', 'Aula', 'Especialidad', 'Materia', 'Régimen', 'Horarios Chapero'];
  const rows = desigs.map(d => [
    d.ID_Asignacion,
    d.Nombre_Aula,
    d.Especialidad || '-',
    d.Nombre_Materia,
    d.Regimen || '-',
    d.Horarios_Chapero || '-'
  ]);
  const title = `Designaciones · ${prof.Apellido}, ${prof.Nombre} (LP ${prof.LP})`;
  const safeBase = `Designaciones_${prof.Apellido}_${prof.LP}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

  openModal(title, `
    <div class="stack-md">
      <div class="row-gap" style="justify-content:space-between;">
        <div class="item-meta">Total de designaciones: <strong>${desigs.length}</strong>${prof.Telefono ? ` · Tel: <strong>${escapeHtml(prof.Telefono)}</strong>` : ''}</div>
        <div class="row-gap">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-prof-excel">Exportar Excel</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-prof-pdf">Exportar PDF</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${rows.map(r => `<tr>${r.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">Sin designaciones asignadas.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `);

  document.getElementById('btn-exp-prof-excel').addEventListener('click', () => {
    exportTableToExcel(safeBase, [...getSchoolHeaderLines(), `Profesor: ${prof.Apellido}, ${prof.Nombre} · LP ${prof.LP}`], headers, rows);
  });

  document.getElementById('btn-exp-prof-pdf').addEventListener('click', () => {
    exportTableToPdf(title, [...getSchoolHeaderLines(), `Profesor: ${prof.Apellido}, ${prof.Nombre} · LP ${prof.LP}`], headers, rows);
  });
}

/* =========================================================================
 * 3. ALUMNOS
 * ========================================================================= */

async function renderStudentsTab(main) {
  const [studentsRaw, classrooms] = await Promise.all([
    apiPost('listStudents', {}, { block: false }),
    apiPost('listClassrooms', {}, { block: false })
  ]);
  const students = studentsRaw.slice().sort(sortByApellidoNombre);
  state.cache.students = students;
  state.cache.classrooms = classrooms;

  const aulaMap = {};
  classrooms.forEach(c => { aulaMap[c.ID_Aula] = c.Nombre_Aula; });

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('3. Alumnos y Cursada')}
      <div class="row-gap">
        <button type="button" class="btn btn-primary" id="btn-new-student">+ Nuevo Aspirante</button>
        <button type="button" class="btn btn-secondary" id="btn-bulk-student">Carga Masiva</button>
        <div class="field" style="max-width:170px;">
          <label for="filter-student-status">Estado</label>
          <select id="filter-student-status">
            <option value="Todos" ${state.studentStatusFilter === 'Todos' ? 'selected' : ''}>Todos</option>
            <option value="Alta" ${state.studentStatusFilter === 'Alta' ? 'selected' : ''}>Alta</option>
            <option value="Baja" ${state.studentStatusFilter === 'Baja' ? 'selected' : ''}>Baja</option>
          </select>
        </div>
        <div class="field">
          <label for="filter-student-aula">Buscar</label>
          <input id="filter-student-aula" type="text" placeholder="Aula, LP, apellido o especialidad..." />
        </div>
      </div>

      <div id="students-list" class="stack-sm"></div>
      <div id="students-pagination"></div>
    </div>
  `;

  bindBackToHomeButtons(main);

  const renderFiltered = () => {
    const q = document.getElementById('filter-student-aula').value.trim().toLowerCase();
    const statusFilter = state.studentStatusFilter;

    const filtered = students.filter(s => {
      const stLower = String(s.Estado || 'Alta').toLowerCase();
      if (statusFilter === 'Alta' && stLower === 'baja') return false;
      if (statusFilter === 'Baja' && stLower !== 'baja') return false;
      if (!q) return true;
      const nomAula = String(aulaMap[s.ID_Aula] || s.ID_Aula || '').toLowerCase();
      return (
        String(s.LP || '').toLowerCase().includes(q) ||
        String(s.Apellido || '').toLowerCase().includes(q) ||
        String(s.Nombre || '').toLowerCase().includes(q) ||
        nomAula.includes(q) ||
        String(s.Especialidad || '').toLowerCase().includes(q)
      );
    }).sort(sortByApellidoNombre);

    const pg = paginateArray(filtered, state.studentPage, PAGE_SIZE_30);
    state.studentPage = pg.page;

    const container = document.getElementById('students-list');
    container.innerHTML = pg.slice.map(s => {
      const isBaja = String(s.Estado || '').toLowerCase() === 'baja';
      return `
        <div class="list-item clickable" data-detail-student="${escapeAttr(s.LP)}">
          <div class="item-main">
            <div class="item-title">${escapeHtml(s.Apellido)}, ${escapeHtml(s.Nombre)} · LP ${escapeHtml(s.LP)}</div>
            <div class="item-meta">Aula: <strong>${escapeHtml(aulaMap[s.ID_Aula] || s.ID_Aula)}</strong> · Esp: ${escapeHtml(s.Especialidad)}</div>
          </div>
          <div class="row-gap">
            <span class="badge ${isBaja ? 'badge-bad' : 'badge-ok'}">${escapeHtml(s.Estado)}</span>
            <button type="button" class="btn btn-secondary btn-sm" data-edit-student="${escapeAttr(s.LP)}">Editar</button>
          </div>
        </div>
      `;
    }).join('') || '<div class="card">Sin resultados.</div>';

    container.querySelectorAll('[data-detail-student]').forEach(row => {
      row.addEventListener('click', e => {
        if (e.target.closest('[data-edit-student]')) return;
        openStudentDetail(row.dataset.detailStudent);
      });
    });

    container.querySelectorAll('[data-edit-student]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const found = state.cache.students.find(x => x.LP === btn.dataset.editStudent);
        openStudentForm(found || null);
      });
    });

    const pgWrap = document.getElementById('students-pagination');
    pgWrap.innerHTML = renderPaginationControls('students-pg-bar', pg.page, pg.totalPages, pg.totalItems);
    bindPaginationControls(pgWrap, pg.page, pg.totalPages, nextP => {
      state.studentPage = nextP;
      renderFiltered();
    });
  };

  document.getElementById('filter-student-status').addEventListener('change', e => {
    state.studentStatusFilter = e.target.value;
    state.studentPage = 1;
    renderFiltered();
  });

  document.getElementById('filter-student-aula').addEventListener('input', () => {
    state.studentPage = 1;
    renderFiltered();
  });

  document.getElementById('btn-new-student').addEventListener('click', () => openStudentForm(null));
  document.getElementById('btn-bulk-student').addEventListener('click', openBulkStudentsModal);
  renderFiltered();
}

function openStudentForm(student) {
  const isEdit = Boolean(student);
  const classrooms = state.cache.classrooms;

  openModal(isEdit ? `Editar Aspirante (${student.LP})` : 'Nuevo Aspirante', `
    <form id="student-form" class="stack-md">
      <div class="field">
        <label>LP</label>
        <input name="LP" required value="${escapeAttr(student ? student.LP : '')}" />
      </div>
      <div class="row-gap">
        <div class="field">
          <label>Apellido</label>
          <input name="Apellido" required value="${escapeAttr(student ? student.Apellido : '')}" />
        </div>
        <div class="field">
          <label>Nombre</label>
          <input name="Nombre" required value="${escapeAttr(student ? student.Nombre : '')}" />
        </div>
      </div>
      <div class="field">
        <label>Aula (actualiza especialidad automáticamente si cambia)</label>
        <select name="ID_Aula" required>
          ${classrooms.map(c => `
            <option value="${escapeAttr(c.ID_Aula)}" ${student && student.ID_Aula === c.ID_Aula ? 'selected' : ''}>
              ${escapeHtml(c.Nombre_Aula)} (${escapeHtml(c.Especialidad)})
            </option>
          `).join('')}
        </select>
      </div>
      <div class="row-gap">
        <div class="field">
          <label>Género</label>
          <select name="Genero">
            <option value="M" ${student && student.Genero === 'M' ? 'selected' : ''}>M</option>
            <option value="F" ${student && student.Genero === 'F' ? 'selected' : ''}>F</option>
            <option value="X" ${student && student.Genero === 'X' ? 'selected' : ''}>X</option>
          </select>
        </div>
        <div class="field">
          <label>Estado</label>
          <select name="Estado">
            <option value="Alta" ${!student || student.Estado !== 'Baja' ? 'selected' : ''}>Alta</option>
            <option value="Baja" ${student && student.Estado === 'Baja' ? 'selected' : ''}>Baja</option>
          </select>
        </div>
      </div>
      <div class="row-gap">
        <button type="submit" class="btn btn-primary" id="btn-save-student">Guardar</button>
        ${isEdit ? `<button type="button" class="btn btn-danger" id="btn-del-student">Eliminar</button>` : ''}
      </div>
    </form>
  `);

  document.getElementById('student-form').addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-student');
    saveBtn.disabled = true;
    const fd = new FormData(e.target);
    try {
      await apiPost('saveStudent', {
        originalLp: isEdit ? student.LP : '',
        student: Object.fromEntries(fd.entries())
      }, { blockerText: 'Guardando aspirante...' });
      closeModal();
      showToast('Aspirante guardado.', 'success');
      renderCurrentTab();
    } catch (err) {
      showToast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });

  const delBtn = document.getElementById('btn-del-student');
  if (delBtn) {
    delBtn.addEventListener('click', async () => {
      delBtn.disabled = true;
      try {
        await apiPost('deleteStudent', { LP: student.LP }, { blockerText: 'Eliminando aspirante...' });
        closeModal();
        showToast('Aspirante eliminado.', 'success');
        renderCurrentTab();
      } catch (err) {
        showToast(err.message, 'error');
        delBtn.disabled = false;
      }
    });
  }
}

async function openStudentDetail(lp) {
  openModal('Detalle de Calificaciones del Aspirante', '<div class="card">Consultando todas las notas...</div>');
  try {
    const info = await apiPost('getStudentAcademicDetail', { LP: lp }, { blockerText: 'Consultando legajo...' });
    const st = info.student;
    const isBaja = String(st.Estado || '').toLowerCase() === 'baja';
    const statusBadge = isBaja
      ? `<span class="badge badge-bad">Baja · Sin calificación activa</span>`
      : info.allApproved
        ? `<span class="badge badge-ok">Todas las materias aprobadas / promocionadas</span>`
        : info.hasPendingFinals
          ? `<span class="badge badge-warn">Debe rendir ${info.pendingFinals.length} examen(es) final(es)</span>`
          : `<span class="badge badge-info">Cursada en progreso</span>`;

    const finalsHtml = (!isBaja && info.hasPendingFinals)
      ? `<div class="card" style="border-color: var(--warning)">
           <div class="card-title">Materias que debe rendir a final</div>
           <ul class="stack-sm" style="margin:0; padding-left:18px;">
             ${info.pendingFinals.map(f => `
               <li><strong>${escapeHtml(f.Nombre_Materia)}</strong> (${escapeHtml(f.Regimen)}) · Prof: ${escapeHtml(f.Profesor || 'Sin asignar')} — ${escapeHtml(f.motivoFinal)}</li>
             `).join('')}
           </ul>
         </div>`
      : '';

    const fmt = v => (v === '' || v === null || v === undefined ? '-' : v);

    const headers = ['Materia', 'Profesor', 'P1 N1', 'P1 N2', 'P1 Rec', 'Prom P1', 'P2 N1', 'P2 N2', 'P2 Rec', 'Prom P2', 'Prom Parcial', 'FINAL', 'Prom Gral', 'Rec Final', 'Prom Final', 'Estado'];
    const exportRows = (info.subjects || []).map(sub => [
      sub.Nombre_Materia,
      sub.Profesor || 'Sin asignar',
      fmt(sub.P1_N1),
      fmt(sub.P1_N2),
      fmt(sub.P1_Rec),
      fmt(sub.Prom_P1),
      fmt(sub.P2_N1),
      fmt(sub.P2_N2),
      fmt(sub.P2_Rec),
      fmt(sub.Prom_P2),
      fmt(sub.Promedio_Parcial),
      fmt(sub.FINAL),
      fmt(sub.Promedio_General),
      fmt(sub.REC_FINAL),
      fmt(sub.Promedio_Final ?? sub.Prom_Final),
      sub.estado
    ]);

    const extraHeaderLines = [
      `Aspirante: ${st.Apellido}, ${st.Nombre} · LP ${st.LP}`,
      `Aula: ${st.Nombre_Aula} · Especialidad: ${st.Especialidad || '-'} · Estado: ${st.Estado || 'Alta'}`
    ];
    const safeBase = `Boletin_${st.Apellido}_${st.LP}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

    openModal(`${st.Apellido}, ${st.Nombre} · LP ${st.LP}`, `
      <div class="stack-md">
        <div class="card">
          <div class="row-gap" style="justify-content:space-between;">
            <div>
              <div><strong>Aula:</strong> ${escapeHtml(st.Nombre_Aula)} · <strong>Especialidad:</strong> ${escapeHtml(st.Especialidad)} · <strong>Estado:</strong> ${escapeHtml(st.Estado)}</div>
              <div style="margin-top:8px;">${statusBadge}</div>
            </div>
            <div class="row-gap">
              <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-student-excel">Exportar Excel</button>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-student-pdf">Exportar PDF</button>
            </div>
          </div>
        </div>
        ${finalsHtml}
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Materia</th>
                <th>Profesor</th>
                <th>P1 N1</th>
                <th>P1 N2</th>
                <th>P1 Rec</th>
                <th>Prom P1</th>
                <th>P2 N1</th>
                <th>P2 N2</th>
                <th>P2 Rec</th>
                <th>Prom P2</th>
                <th>Prom Parcial</th>
                <th>FINAL</th>
                <th>Prom Gral</th>
                <th>Rec Final</th>
                <th>Prom Final</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              ${info.subjects.map(sub => `
                <tr>
                  <td><strong>${escapeHtml(sub.Nombre_Materia)}</strong></td>
                  <td>${escapeHtml(sub.Profesor || 'Sin asignar')}</td>
                  <td>${fmt(sub.P1_N1)}</td>
                  <td>${fmt(sub.P1_N2)}</td>
                  <td>${fmt(sub.P1_Rec)}</td>
                  <td><strong>${fmt(sub.Prom_P1)}</strong></td>
                  <td>${fmt(sub.P2_N1)}</td>
                  <td>${fmt(sub.P2_N2)}</td>
                  <td>${fmt(sub.P2_Rec)}</td>
                  <td><strong>${fmt(sub.Prom_P2)}</strong></td>
                  <td><strong>${fmt(sub.Promedio_Parcial)}</strong></td>
                  <td><strong>${fmt(sub.FINAL)}</strong></td>
                  <td><strong>${fmt(sub.Promedio_General)}</strong></td>
                  <td><strong>${fmt(sub.REC_FINAL)}</strong></td>
                  <td><strong>${fmt(sub.Promedio_Final ?? sub.Prom_Final)}</strong></td>
                  <td><span class="badge ${sub.requiereFinal ? 'badge-warn' : 'badge-ok'}">${escapeHtml(sub.estado)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `);

    document.getElementById('btn-exp-student-excel').addEventListener('click', () => {
      exportTableToExcel(safeBase, [...getSchoolHeaderLines(), ...extraHeaderLines], headers, exportRows);
    });

    document.getElementById('btn-exp-student-pdf').addEventListener('click', () => {
      exportTableToPdf(`Detalle · ${st.Apellido}, ${st.Nombre} (LP ${st.LP})`, [...getSchoolHeaderLines(), ...extraHeaderLines], headers, exportRows);
    });
  } catch (err) {
    openModal('Error', `<div class="card">${escapeHtml(err.message)}</div>`);
  }
}

function openBulkStudentsModal() {
  openModal('Carga Masiva de Aspirantes', `
    <form id="bulk-student-form" class="stack-md">
      <p class="item-meta">Pegá filas separadas por coma o tabulación en este orden:<br/><code>LP, Apellido, Nombre, Aula(ID o Nombre), Genero, Estado</code></p>
      <textarea id="bulk-students-text" rows="7" placeholder="3001, Perez, Juan, 101, M, Alta&#10;3002, Gomez, Ana, 101, F, Alta"></textarea>
      <button type="submit" class="btn btn-primary" id="btn-import-bulk">Importar Aspirantes</button>
    </form>
  `);

  document.getElementById('bulk-student-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('btn-import-bulk');
    btn.disabled = true;
    const lines = document.getElementById('bulk-students-text').value
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean);

    const students = lines.map(line => {
      const parts = line.includes('\t') ? line.split('\t') : line.split(',');
      return {
        LP: (parts[0] || '').trim(),
        Apellido: (parts[1] || '').trim(),
        Nombre: (parts[2] || '').trim(),
        ID_Aula: (parts[3] || '').trim(),
        Genero: (parts[4] || '').trim(),
        Estado: (parts[5] || 'Alta').trim()
      };
    });

    try {
      const res = await apiPost('bulkSaveStudents', { students }, { blockerText: 'Importando aspirantes...' });
      closeModal();
      showToast(`Importados: ${res.created} nuevos, ${res.updated} actualizados.`, 'success');
      renderCurrentTab();
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
}

/* =========================================================================
 * 4. ASIGNACIONES
 * ========================================================================= */

async function renderAssignmentsTab(main) {
  const [assignments, users, classrooms, subjects] = await Promise.all([
    apiPost('listAssignments', {}, { block: false }),
    apiPost('listUsers', {}, { block: false }),
    apiPost('listClassrooms', {}, { block: false }),
    apiPost('listSubjects', {}, { block: false })
  ]);
  state.cache.assignments = assignments;
  state.cache.users = users;
  state.cache.classrooms = classrooms;
  state.cache.subjects = subjects;

  const profs = users.filter(u => String(u.Rol || '').toLowerCase() === 'profesor').sort(sortByApellidoNombre);
  const profMap = {};
  users.forEach(u => { profMap[u.LP] = `${u.Apellido}, ${u.Nombre}`; });
  const aulaMap = {};
  classrooms.forEach(c => { aulaMap[c.ID_Aula] = c.Nombre_Aula; });
  const matMap = {};
  subjects.forEach(m => { matMap[m.ID_Materia] = m.Nombre_Materia; });

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('4. Asignaciones (Aula + Materia)')}
      <form id="assignment-form" class="card stack-md">
        <div class="card-title">Nueva Asignación (1 profesor por Aula + Materia)</div>
        <div class="row-gap">
          <div class="field">
            <label>Profesor</label>
            <select name="LP_Profesor" required>
              <option value="">Seleccionar...</option>
              ${profs.map(p => `<option value="${escapeAttr(p.LP)}">${escapeHtml(p.Apellido)}, ${escapeHtml(p.Nombre)} (${escapeHtml(p.LP)})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Aula</label>
            <select name="ID_Aula" required>
              <option value="">Seleccionar...</option>
              ${classrooms.map(c => `<option value="${escapeAttr(c.ID_Aula)}">${escapeHtml(c.Nombre_Aula)} (${escapeHtml(c.Especialidad)})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Materia</label>
            <select name="ID_Materia" required>
              <option value="">Seleccionar...</option>
              ${subjects.map(m => `<option value="${escapeAttr(m.ID_Materia)}">${escapeHtml(m.Nombre_Materia)} (${escapeHtml(m.Regimen)})</option>`).join('')}
            </select>
          </div>
        </div>
        <button type="submit" class="btn btn-primary" id="btn-save-asg">Asignar</button>
      </form>

      <div class="stack-sm">
        ${assignments.map(a => `
          <div class="list-item">
            <div class="item-main">
              <div class="item-title">${escapeHtml(aulaMap[a.ID_Aula] || a.ID_Aula)} · ${escapeHtml(matMap[a.ID_Materia] || a.ID_Materia)}</div>
              <div class="item-meta">Profesor: <strong>${escapeHtml(profMap[a.LP_Profesor] || a.LP_Profesor)}</strong> · ID ${escapeHtml(a.ID_Asignacion)}</div>
            </div>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-asg="${escapeAttr(a.ID_Asignacion)}">Quitar</button>
          </div>
        `).join('') || '<div class="card">Sin asignaciones cargadas.</div>'}
      </div>
    </div>
  `;

  bindBackToHomeButtons(main);

  document.getElementById('assignment-form').addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-asg');
    saveBtn.disabled = true;
    const assignment = Object.fromEntries(new FormData(e.target).entries());
    try {
      await apiPost('saveAssignment', { assignment }, { blockerText: 'Guardando asignación...' });
      showToast('Asignación guardada.', 'success');
      renderCurrentTab();
    } catch (err) {
      if (err.message.includes('Confirme reemplazo')) {
        if (confirm(err.message + '\n\n¿Desea reemplazar al profesor actual?')) {
          try {
            await apiPost('saveAssignment', { assignment, replaceExisting: true }, { blockerText: 'Reasignando profesor...' });
            showToast('Profesor reasignado.', 'success');
            renderCurrentTab();
          } catch (err2) {
            showToast(err2.message, 'error');
            saveBtn.disabled = false;
          }
        } else {
          saveBtn.disabled = false;
        }
      } else {
        showToast(err.message, 'error');
        saveBtn.disabled = false;
      }
    }
  });

  main.querySelectorAll('[data-del-asg]').forEach(btn => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await apiPost('deleteAssignment', { ID_Asignacion: btn.dataset.delAsg }, { blockerText: 'Quitando asignación...' });
        showToast('Asignación eliminada.', 'success');
        renderCurrentTab();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}

/* =========================================================================
 * 12. COORDINADORES (SECCIÓN ADMIN)
 * ========================================================================= */

async function renderCoordinatorsTab(main) {
  const [coordinators, users, subjects] = await Promise.all([
    apiPost('listCoordinators', {}, { block: false }),
    apiPost('listUsers', {}, { block: false }),
    apiPost('listSubjects', {}, { block: false })
  ]);

  state.cache.coordinators = coordinators;
  state.cache.users = users;
  state.cache.subjects = subjects;

  const profs = users
    .filter(u => String(u.Rol || '').toLowerCase() === 'profesor')
    .sort(sortByApellidoNombre);

  const sortedSubjects = subjects
    .slice()
    .sort((a, b) => String(a.Nombre_Materia || '').localeCompare(String(b.Nombre_Materia || ''), 'es'));

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('12. Coordinadores por Materia')}

      <form id="coordinator-form" class="card stack-md">
        <div class="card-title" style="margin:0;">Asignar Coordinador</div>
        <div class="row-gap" style="align-items:flex-end;">
          <div class="field" style="flex:1; min-width:220px;">
            <label for="coord-prof-select">Profesor</label>
            <select id="coord-prof-select" name="LP_Coordinador" required>
              <option value="">Seleccionar profesor...</option>
              ${profs.map(p => `
                <option value="${escapeAttr(p.LP)}">${escapeHtml(p.Apellido)}, ${escapeHtml(p.Nombre)} (LP ${escapeHtml(p.LP)})</option>
              `).join('')}
            </select>
          </div>
          <div class="field" style="flex:1; min-width:220px;">
            <label for="coord-mat-select">Materia</label>
            <select id="coord-mat-select" name="ID_Materia" required>
              <option value="">Seleccionar materia...</option>
              ${sortedSubjects.map(m => `
                <option value="${escapeAttr(m.ID_Materia)}">${escapeHtml(m.Nombre_Materia)}</option>
              `).join('')}
            </select>
          </div>
          <button type="submit" class="btn btn-primary" id="btn-save-coord">Guardar</button>
        </div>
      </form>

      <div id="coordinators-list" class="stack-sm">
        ${coordinators.map(c => `
          <div class="list-item clickable" data-open-coord="${escapeAttr(c.ID_Materia)}">
            <div class="item-main">
              <div class="item-title">${escapeHtml(c.Nombre_Coordinador)} · <span class="item-meta">Materia:</span> <strong>${escapeHtml(c.Nombre_Materia)}</strong></div>
              <div class="item-meta">LP ${escapeHtml(c.LP_Coordinador)} · Teléfono: <strong>${escapeHtml(c.Telefono || '-')}</strong> · Docentes en aulas: <strong>${(c.designaciones || []).length}</strong></div>
            </div>
            <div class="row-gap">
              <button type="button" class="btn btn-danger-outline btn-sm" data-del-coord="${escapeAttr(c.ID_Materia)}" data-del-coord-lp="${escapeAttr(c.LP_Coordinador)}">Quitar</button>
            </div>
          </div>
        `).join('') || '<div class="card">No hay coordinadores asignados.</div>'}
      </div>
    </div>
  `;

  bindBackToHomeButtons(main);

  document.getElementById('coordinator-form').addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-coord');
    saveBtn.disabled = true;
    const lpCoord = document.getElementById('coord-prof-select').value;
    const idMat = document.getElementById('coord-mat-select').value;
    try {
      await apiPost('saveCoordinator', {
        coordinator: { LP_Coordinador: lpCoord, ID_Materia: idMat }
      }, { blockerText: 'Guardando coordinador...' });
      showToast('Coordinador guardado.', 'success');
      renderCurrentTab();
    } catch (err) {
      showToast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });

  main.querySelectorAll('[data-open-coord]').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('[data-del-coord]')) return;
      const found = state.cache.coordinators.find(x => x.ID_Materia === row.dataset.openCoord);
      if (found) openCoordinatorDetailModal(found);
    });
  });

  main.querySelectorAll('[data-del-coord]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      btn.disabled = true;
      try {
        await apiPost('deleteCoordinator', {
          ID_Materia: btn.dataset.delCoord,
          LP_Coordinador: btn.dataset.delCoordLp
        }, { blockerText: 'Quitando coordinador...' });
        showToast('Coordinador eliminado.', 'success');
        renderCurrentTab();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}

function openCoordinatorDetailModal(coord) {
  const desigs = coord.designaciones || [];
  const headers = ['Profesor Designado', 'LP', 'Aula', 'Especialidad', 'Horarios Chapero'];
  const rows = desigs.map(d => [
    d.Nombre_Profesor || '-',
    d.LP_Profesor || '-',
    d.Nombre_Aula || '-',
    d.Especialidad || '-',
    d.Horarios_Chapero || '-'
  ]);

  const title = `Coordinador · ${coord.Nombre_Coordinador} (${coord.Nombre_Materia})`;
  const extraLines = [
    `Coordinador: ${coord.Apellido ? `${coord.Apellido}, ${coord.Nombre}` : coord.Nombre_Coordinador} (LP ${coord.LP_Coordinador})`,
    `Teléfono: ${coord.Telefono || '-'} · Materia coordinada: ${coord.Nombre_Materia}`
  ];
  const safeBase = `Coordinador_${coord.Apellido || coord.Nombre_Coordinador}_${coord.Nombre_Materia}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

  openModal(title, `
    <div class="stack-md">
      <div class="card stack-sm">
        <div><strong>Nombre y Apellido:</strong> ${escapeHtml(coord.Nombre || '-')} ${escapeHtml(coord.Apellido || '')}</div>
        <div><strong>Teléfono:</strong> ${escapeHtml(coord.Telefono || '-')}</div>
        <div><strong>Materia:</strong> ${escapeHtml(coord.Nombre_Materia || '-')}</div>
      </div>

      <div class="row-gap" style="justify-content:space-between;">
        <div class="card-title" style="margin:0;">Profesores designados en aulas (${desigs.length})</div>
        <div class="row-gap">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-coord-excel">Exportar Excel</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-coord-pdf">Exportar PDF</button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${rows.map(r => `<tr>${r.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">No hay profesores asignados a esta materia en las aulas.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `);

  document.getElementById('btn-exp-coord-excel').addEventListener('click', () => {
    exportTableToExcel(safeBase, [...getSchoolHeaderLines(), ...extraLines], headers, rows);
  });

  document.getElementById('btn-exp-coord-pdf').addEventListener('click', () => {
    exportTableToPdf(title, [...getSchoolHeaderLines(), ...extraLines], headers, rows);
  });
}

/* =========================================================================
 * 5. AULAS
 * ========================================================================= */

async function renderClassroomsTab(main) {
  const [classrooms, students] = await Promise.all([
    apiPost('listClassrooms', {}, { block: false }),
    apiPost('listStudents', {}, { block: false })
  ]);
  state.cache.classrooms = classrooms;
  state.cache.students = students;

  const countByAula = {};
  students.forEach(s => {
    if (!s.ID_Aula) return;
    countByAula[s.ID_Aula] = (countByAula[s.ID_Aula] || 0) + 1;
  });

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('5. Aulas')}
      <button type="button" class="btn btn-primary" id="btn-new-aula">+ Nueva Aula</button>
      <div class="stack-sm">
        ${classrooms.map(c => {
          const totalAl = countByAula[c.ID_Aula] || 0;
          return `
            <div class="list-item clickable" data-open-aula="${escapeAttr(c.ID_Aula)}">
              <div class="item-main">
                <div class="item-title">Aula ${escapeHtml(c.Nombre_Aula)} <span class="item-meta">(${escapeHtml(c.ID_Aula)})</span></div>
                <div class="item-meta">Especialidad: <strong>${escapeHtml(c.Especialidad)}</strong> · Alumnos: <strong>${totalAl}</strong></div>
              </div>
              <div class="row-gap">
                <span class="badge ${c.Activa === 'SI' ? 'badge-ok' : 'badge-bad'}">${c.Activa === 'SI' ? 'Activa' : 'Inactiva'}</span>
                <button type="button" class="btn btn-secondary btn-sm" data-edit-aula="${escapeAttr(c.ID_Aula)}">Editar</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  bindBackToHomeButtons(main);
  document.getElementById('btn-new-aula').addEventListener('click', () => openClassroomForm(null));

  main.querySelectorAll('[data-open-aula]').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('[data-edit-aula]')) return;
      const found = state.cache.classrooms.find(x => x.ID_Aula === row.dataset.openAula);
      if (found) openClassroomStudentsModal(found);
    });
  });

  main.querySelectorAll('[data-edit-aula]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const found = state.cache.classrooms.find(x => x.ID_Aula === btn.dataset.editAula);
      openClassroomForm(found || null);
    });
  });
}

async function openClassroomStudentsModal(aula) {
  openModal(`Aula ${aula.Nombre_Aula} · Aspirantes`, '<div class="card">Cargando alumnos del aula...</div>');

  const refreshModalList = async () => {
    const allStudents = await apiPost('listStudents', {}, { block: false });
    state.cache.students = allStudents;

    const aulaStudents = allStudents
      .filter(s => String(s.ID_Aula || '').trim() === String(aula.ID_Aula || '').trim())
      .sort(sortByApellidoNombre);

    const headers = ['#', 'LP', 'Apellido', 'Nombre', 'Género', 'Especialidad', 'Estado'];
    const exportRows = aulaStudents.map((s, idx) => [
      idx + 1,
      s.LP,
      s.Apellido,
      s.Nombre,
      s.Genero || '-',
      s.Especialidad || aula.Especialidad || '-',
      s.Estado || 'Alta'
    ]);

    const extraHeaderLines = [
      `Aula: ${aula.Nombre_Aula} (${aula.ID_Aula}) · Especialidad: ${aula.Especialidad || '-'}`,
      `Total de aspirantes en el aula: ${aulaStudents.length}`
    ];
    const safeBase = `Alumnos_Aula_${aula.Nombre_Aula}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

    openModal(`Aula ${aula.Nombre_Aula} (${aula.Especialidad}) · ${aulaStudents.length} alumno(s)`, `
      <div class="stack-md">
        <div class="row-gap" style="justify-content:space-between;">
          <div class="item-meta">Aspirantes asignados a esta aula: <strong>${aulaStudents.length}</strong></div>
          <div class="row-gap">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-aula-excel">Exportar Excel</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-aula-pdf">Exportar PDF</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>LP</th>
                <th>Apellido y Nombre</th>
                <th>Género</th>
                <th>Estado</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              ${aulaStudents.map((s, i) => {
                const isBaja = String(s.Estado || '').toLowerCase() === 'baja';
                return `
                  <tr>
                    <td>${i + 1}</td>
                    <td>${escapeHtml(s.LP)}</td>
                    <td><strong>${escapeHtml(s.Apellido)}</strong>, ${escapeHtml(s.Nombre)}</td>
                    <td>${escapeHtml(s.Genero || '-')}</td>
                    <td><span class="badge ${isBaja ? 'badge-bad' : 'badge-ok'}">${escapeHtml(s.Estado || 'Alta')}</span></td>
                    <td>
                      <button type="button" class="btn btn-danger-outline btn-sm" data-unassign-lp="${escapeAttr(s.LP)}">
                        Desasignar
                      </button>
                    </td>
                  </tr>
                `;
              }).join('') || '<tr><td colspan="6">No hay aspirantes asignados a esta aula.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `);

    document.getElementById('btn-exp-aula-excel').addEventListener('click', () => {
      exportTableToExcel(safeBase, [...getSchoolHeaderLines(), ...extraHeaderLines], headers, exportRows);
    });

    document.getElementById('btn-exp-aula-pdf').addEventListener('click', () => {
      exportTableToPdf(`Alumnos · Aula ${aula.Nombre_Aula}`, [...getSchoolHeaderLines(), ...extraHeaderLines], headers, exportRows);
    });

    document.querySelectorAll('[data-unassign-lp]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const lp = btn.dataset.unassignLp;
        const st = aulaStudents.find(x => x.LP === lp);
        if (!st) return;
        if (!confirm(`¿Desasignar a ${st.Apellido}, ${st.Nombre} (LP ${st.LP}) del Aula ${aula.Nombre_Aula}?`)) {
          return;
        }
        btn.disabled = true;
        try {
          await apiPost('saveStudent', {
            originalLp: st.LP,
            student: {
              LP: st.LP,
              Apellido: st.Apellido,
              Nombre: st.Nombre,
              ID_Aula: '',
              Especialidad: st.Especialidad || '',
              Genero: st.Genero || '',
              Estado: st.Estado || 'Alta'
            }
          }, { blockerText: 'Desasignando aspirante...' });
          showToast(`Aspirante LP ${st.LP} desasignado del aula.`, 'success');
          await refreshModalList();
          renderCurrentTab();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
      });
    });
  };

  try {
    await refreshModalList();
  } catch (err) {
    openModal('Error', `<div class="card">${escapeHtml(err.message)}</div>`);
  }
}

function openClassroomForm(aula) {
  const isEdit = Boolean(aula);
  openModal(isEdit ? `Editar Aula (${aula.Nombre_Aula})` : 'Nueva Aula', `
    <form id="aula-form" class="stack-md">
      <div class="field">
        <label>Nombre_Aula</label>
        <input name="Nombre_Aula" required value="${escapeAttr(aula ? aula.Nombre_Aula : '')}" placeholder="Ej. 101" />
      </div>
      <div class="row-gap">
        <div class="field">
          <label>Especialidad</label>
          <select name="Especialidad" required>
            <option value="Seguridad" ${aula && aula.Especialidad === 'Seguridad' ? 'selected' : ''}>Seguridad</option>
            <option value="Bomberos" ${aula && aula.Especialidad === 'Bomberos' ? 'selected' : ''}>Bomberos</option>
            <option value="Comunicaciones" ${aula && aula.Especialidad === 'Comunicaciones' ? 'selected' : ''}>Comunicaciones</option>
          </select>
        </div>
        <div class="field">
          <label>Activa</label>
          <select name="Activa">
            <option value="SI" ${!aula || aula.Activa === 'SI' ? 'selected' : ''}>SI</option>
            <option value="NO" ${aula && aula.Activa === 'NO' ? 'selected' : ''}>NO</option>
          </select>
        </div>
      </div>
      <div class="row-gap">
        <button type="submit" class="btn btn-primary" id="btn-save-aula">Guardar</button>
        ${isEdit ? `<button type="button" class="btn btn-danger" id="btn-del-aula">Eliminar</button>` : ''}
      </div>
    </form>
  `);

  document.getElementById('aula-form').addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-aula');
    saveBtn.disabled = true;
    const classroom = Object.fromEntries(new FormData(e.target).entries());
    try {
      await apiPost('saveClassroom', { originalId: isEdit ? aula.ID_Aula : '', classroom }, { blockerText: 'Guardando aula...' });
      closeModal();
      showToast('Aula guardada.', 'success');
      renderCurrentTab();
    } catch (err) {
      showToast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });

  const delBtn = document.getElementById('btn-del-aula');
  if (delBtn) {
    delBtn.addEventListener('click', async () => {
      delBtn.disabled = true;
      try {
        await apiPost('deleteClassroom', { ID_Aula: aula.ID_Aula }, { blockerText: 'Eliminando aula...' });
        closeModal();
        showToast('Aula eliminada.', 'success');
        renderCurrentTab();
      } catch (err) {
        showToast(err.message, 'error');
        delBtn.disabled = false;
      }
    });
  }
}

/* =========================================================================
 * 6. MATERIAS
 * ========================================================================= */

async function renderSubjectsTab(main) {
  const [subjects, coordinators, assignments] = await Promise.all([
    apiPost('listSubjects', {}, { block: false }),
    apiPost('listCoordinators', {}, { block: false }),
    apiPost('listAssignments', {}, { block: false })
  ]);

  state.cache.subjects = subjects;
  state.cache.coordinators = coordinators;
  state.cache.assignments = assignments;

  const coordByMat = {};
  coordinators.forEach(c => { coordByMat[c.ID_Materia] = c; });

  const asgsByMat = {};
  assignments.forEach(a => {
    if (!asgsByMat[a.ID_Materia]) asgsByMat[a.ID_Materia] = [];
    asgsByMat[a.ID_Materia].push(a);
  });

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('6. Materias')}
      <button type="button" class="btn btn-primary" id="btn-new-mat">+ Nueva Materia</button>
      <div class="stack-sm">
        ${subjects.map(m => {
          const esps = ['Seguridad', 'Bomberos', 'Comunicaciones'].filter(k => m[k] === 'SI').join(', ');
          const coord = coordByMat[m.ID_Materia];
          const profCount = (asgsByMat[m.ID_Materia] || []).length;
          return `
            <div class="list-item clickable" data-open-mat="${escapeAttr(m.ID_Materia)}">
              <div class="item-main">
                <div class="item-title">${escapeHtml(m.Nombre_Materia)} <span class="item-meta">(${escapeHtml(m.ID_Materia)})</span></div>
                <div class="item-meta">${escapeHtml(m.Regimen)} · Promocional: <strong>${escapeHtml(m.Promocional)}</strong> · Esp: ${escapeHtml(esps)} · Coord: <strong>${escapeHtml(coord ? coord.Nombre_Coordinador : 'Sin asignar')}</strong> · Docentes: <strong>${profCount}</strong></div>
              </div>
              <div class="row-gap">
                <span class="badge ${m.Activa === 'SI' ? 'badge-ok' : 'badge-bad'}">${m.Activa === 'SI' ? 'Activa' : 'Inactiva'}</span>
                <button type="button" class="btn btn-secondary btn-sm" data-edit-mat="${escapeAttr(m.ID_Materia)}">Editar</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  bindBackToHomeButtons(main);
  document.getElementById('btn-new-mat').addEventListener('click', () => openSubjectForm(null));

  main.querySelectorAll('[data-open-mat]').forEach(row => {
    row.addEventListener('click', e => {
      if (e.target.closest('[data-edit-mat]')) return;
      const matId = row.dataset.openMat;
      const found = state.cache.subjects.find(x => x.ID_Materia === matId);
      if (found) {
        openSubjectDetailModal(found, coordByMat[matId] || null, asgsByMat[matId] || []);
      }
    });
  });

  main.querySelectorAll('[data-edit-mat]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const found = state.cache.subjects.find(x => x.ID_Materia === btn.dataset.editMat);
      openSubjectForm(found || null);
    });
  });
}

function openSubjectDetailModal(mat, coord, matAssignments) {
  const coordName = coord ? coord.Nombre_Coordinador : 'Sin asignar';
  const headers = ['Docente Asignado', 'LP', 'Aula', 'Especialidad', 'Horarios Chapero'];
  const rows = matAssignments.map(a => [
    a.Nombre_Profesor || a.LP_Profesor || '-',
    a.LP_Profesor || '-',
    a.Nombre_Aula || a.ID_Aula || '-',
    a.Especialidad || '-',
    a.Horarios_Chapero || '-'
  ]);

  const title = `Materia · ${mat.Nombre_Materia}`;
  const extraLines = [
    `Materia: ${mat.Nombre_Materia} (${mat.ID_Materia}) · Régimen: ${mat.Regimen || '-'}`,
    `Coordinador: ${coordName}`
  ];
  const safeBase = `Materia_${mat.Nombre_Materia}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

  openModal(title, `
    <div class="stack-md">
      <div class="card stack-sm">
        <div><strong>Materia:</strong> ${escapeHtml(mat.Nombre_Materia)}</div>
        <div><strong>Coordinador:</strong> ${escapeHtml(coordName)}${coord && coord.Telefono && coord.Telefono !== '-' ? ` · Tel: ${escapeHtml(coord.Telefono)}` : ''}</div>
      </div>

      <div class="row-gap" style="justify-content:space-between;">
        <div class="card-title" style="margin:0;">Docentes asignados (${matAssignments.length})</div>
        <div class="row-gap">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-mat-excel">Exportar Excel</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-mat-pdf">Exportar PDF</button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${rows.map(r => `<tr>${r.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">Sin docentes asignados a esta materia.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `);

  document.getElementById('btn-exp-mat-excel').addEventListener('click', () => {
    exportTableToExcel(safeBase, [...getSchoolHeaderLines(), ...extraLines], headers, rows);
  });

  document.getElementById('btn-exp-mat-pdf').addEventListener('click', () => {
    exportTableToPdf(title, [...getSchoolHeaderLines(), ...extraLines], headers, rows);
  });
}

function openSubjectForm(mat) {
  const isEdit = Boolean(mat);
  openModal(isEdit ? `Editar Materia (${mat.Nombre_Materia})` : 'Nueva Materia', `
    <form id="mat-form" class="stack-md">
      <div class="field">
        <label>Nombre_Materia</label>
        <input name="Nombre_Materia" required value="${escapeAttr(mat ? mat.Nombre_Materia : '')}" />
      </div>
      <div class="row-gap">
        <div class="field">
          <label>Régimen</label>
          <select name="Regimen">
            <option value="Anual" ${!mat || mat.Regimen === 'Anual' ? 'selected' : ''}>Anual</option>
            <option value="Cuatrimestral" ${mat && mat.Regimen === 'Cuatrimestral' ? 'selected' : ''}>Cuatrimestral</option>
          </select>
        </div>
        <div class="field">
          <label>Promocional</label>
          <select name="Promocional">
            <option value="SI" ${!mat || mat.Promocional === 'SI' ? 'selected' : ''}>SI</option>
            <option value="NO" ${mat && mat.Promocional === 'NO' ? 'selected' : ''}>NO (Final obligatorio)</option>
          </select>
        </div>
      </div>
      <div class="row-gap">
        <div class="field">
          <label>Seguridad</label>
          <select name="Seguridad">
            <option value="SI" ${mat && mat.Seguridad === 'SI' ? 'selected' : ''}>SI</option>
            <option value="NO" ${!mat || mat.Seguridad !== 'SI' ? 'selected' : ''}>NO</option>
          </select>
        </div>
        <div class="field">
          <label>Bomberos</label>
          <select name="Bomberos">
            <option value="SI" ${mat && mat.Bomberos === 'SI' ? 'selected' : ''}>SI</option>
            <option value="NO" ${!mat || mat.Bomberos !== 'SI' ? 'selected' : ''}>NO</option>
          </select>
        </div>
        <div class="field">
          <label>Comunicaciones</label>
          <select name="Comunicaciones">
            <option value="SI" ${mat && mat.Comunicaciones === 'SI' ? 'selected' : ''}>SI</option>
            <option value="NO" ${!mat || mat.Comunicaciones !== 'SI' ? 'selected' : ''}>NO</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label>Activa</label>
        <select name="Activa">
          <option value="SI" ${!mat || mat.Activa === 'SI' ? 'selected' : ''}>SI</option>
          <option value="NO" ${mat && mat.Activa === 'NO' ? 'selected' : ''}>NO</option>
        </select>
      </div>
      <div class="row-gap">
        <button type="submit" class="btn btn-primary" id="btn-save-mat">Guardar</button>
        ${isEdit ? `<button type="button" class="btn btn-danger" id="btn-del-mat">Eliminar</button>` : ''}
      </div>
    </form>
  `);

  document.getElementById('mat-form').addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-mat');
    saveBtn.disabled = true;
    const subject = Object.fromEntries(new FormData(e.target).entries());
    try {
      await apiPost('saveSubject', { originalId: isEdit ? mat.ID_Materia : '', subject }, { blockerText: 'Guardando materia...' });
      closeModal();
      showToast('Materia guardada.', 'success');
      renderCurrentTab();
    } catch (err) {
      showToast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });

  const delBtn = document.getElementById('btn-del-mat');
  if (delBtn) {
    delBtn.addEventListener('click', async () => {
      delBtn.disabled = true;
      try {
        await apiPost('deleteSubject', { ID_Materia: mat.ID_Materia }, { blockerText: 'Eliminando materia...' });
        closeModal();
        showToast('Materia eliminada.', 'success');
        renderCurrentTab();
      } catch (err) {
        showToast(err.message, 'error');
        delBtn.disabled = false;
      }
    });
  }
}

/* =========================================================================
 * 11. PRESENTISMO · VISTA DE BEDEL / SUB-BEDEL
 * ========================================================================= */

async function renderBedelWorkspaceTab(main) {
  const info = await apiPost('getBedelWorkspace', {}, { blockerText: 'Cargando aula asignada...' });
  const aula = info.classroom;
  const students = (info.students || []).slice().sort(sortByApellidoNombre);
  const today = info.today || getTodayDateInputValue();

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader(`Presentismo · Aula ${aula.Nombre_Aula} (${aula.Especialidad})`)}

      <div class="card">
        <div class="row-gap" style="justify-content:space-between;">
          <div>
            <div class="card-title" style="margin:0;">Puesto asignado: ${escapeHtml(info.rolPuesto)}</div>
            <div class="item-meta">Fecha del parte: <strong>${escapeHtml(today)}</strong> · Aspirantes activos en aula: <strong>${students.length}</strong></div>
          </div>
          <span class="badge badge-ok">${students.length} de Alta</span>
        </div>
      </div>

      <div class="card stack-md">
        <div class="card-title" style="margin:0;">Cargar ausencia al listado (Borrador)</div>
        <form id="bedel-draft-form" class="row-gap" style="align-items:flex-end;">
          <div class="field" style="flex:2; min-width:220px;">
            <label for="bedel-student-select">Aspirante de Alta</label>
            <select id="bedel-student-select" required>
              <option value="">-- Seleccionar aspirante --</option>
              ${students.map(s => `
                <option value="${escapeAttr(s.LP)}">${escapeHtml(s.Apellido)}, ${escapeHtml(s.Nombre)} (LP ${escapeHtml(s.LP)})</option>
              `).join('')}
            </select>
          </div>
          <div class="field" style="flex:3; min-width:220px;">
            <label for="bedel-motivo-input">Motivo de la ausencia</label>
            <input id="bedel-motivo-input" type="text" required placeholder="Ej. Parte médico, comisión, particular..." />
          </div>
          <button type="submit" class="btn btn-primary" id="btn-bedel-add">Agregar</button>
        </form>
      </div>

      <div class="card stack-md">
        <div class="row-gap" style="justify-content:space-between;">
          <div class="card-title" style="margin:0;">Listado en pantalla antes de guardar (<span id="bedel-draft-count">${state.bedelDraft.length}</span>)</div>
          <button type="button" class="btn btn-success" id="btn-bedel-save" ${state.bedelDraft.length === 0 ? 'disabled' : ''}>Guardar</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>LP</th>
                <th>Apellido y Nombre</th>
                <th>Aula</th>
                <th>Motivo</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody id="bedel-draft-tbody"></tbody>
          </table>
        </div>
      </div>

      <div class="card stack-md">
        <div class="card-title" style="margin:0;">Registradas hoy (${escapeHtml(today)}) en la planilla</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>LP</th>
                <th>Apellido y Nombre</th>
                <th>Aula</th>
                <th>Motivo</th>
              </tr>
            </thead>
            <tbody>
              ${(info.savedToday || []).map(r => `
                <tr>
                  <td>${escapeHtml(r.Fecha)}</td>
                  <td>${escapeHtml(r.LP)}</td>
                  <td>${escapeHtml(r.Apellido_Nombre)}</td>
                  <td>${escapeHtml(r.Nombre_Aula)}</td>
                  <td>${escapeHtml(r.Motivo)}</td>
                </tr>
              `).join('') || '<tr><td colspan="5">Todavía no hay ausencias guardadas hoy.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const renderDraftRows = () => {
    const tbody = document.getElementById('bedel-draft-tbody');
    const countEl = document.getElementById('bedel-draft-count');
    const saveBtn = document.getElementById('btn-bedel-save');
    if (countEl) countEl.textContent = String(state.bedelDraft.length);
    if (saveBtn) saveBtn.disabled = state.bedelDraft.length === 0;
    if (!tbody) return;

    if (state.bedelDraft.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6">Agregá filas con el botón Agregar y luego presioná Guardar.</td></tr>';
      return;
    }

    tbody.innerHTML = state.bedelDraft.map((item, idx) => `
      <tr>
        <td>${escapeHtml(item.Fecha)}</td>
        <td>${escapeHtml(item.LP)}</td>
        <td>${escapeHtml(item.Apellido_Nombre)}</td>
        <td>${escapeHtml(item.Nombre_Aula)}</td>
        <td>${escapeHtml(item.Motivo)}</td>
        <td>
          <button type="button" class="btn btn-danger-outline btn-sm" data-remove-draft="${idx}">Eliminar</button>
        </td>
      </tr>
    `).join('');

    tbody.querySelectorAll('[data-remove-draft]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.removeDraft);
        state.bedelDraft.splice(idx, 1);
        renderDraftRows();
      });
    });
  };

  renderDraftRows();

  document.getElementById('bedel-draft-form').addEventListener('submit', e => {
    e.preventDefault();
    const sel = document.getElementById('bedel-student-select');
    const motInput = document.getElementById('bedel-motivo-input');
    const lp = sel.value;
    const motivo = motInput.value.trim();

    if (!lp) {
      showToast('Seleccione un aspirante.', 'error');
      return;
    }
    if (!motivo) {
      showToast('Ingrese el motivo de la ausencia.', 'error');
      return;
    }

    const st = students.find(s => s.LP === lp);
    if (!st) return;

    state.bedelDraft.push({
      Fecha: today,
      LP: st.LP,
      Apellido_Nombre: `${st.Apellido}, ${st.Nombre}`,
      ID_Aula: aula.ID_Aula,
      Nombre_Aula: aula.Nombre_Aula,
      Motivo: motivo
    });

    sel.value = '';
    motInput.value = '';
    motInput.focus();
    renderDraftRows();
  });

  document.getElementById('btn-bedel-save').addEventListener('click', async () => {
    if (state.bedelDraft.length === 0) return;
    const saveBtn = document.getElementById('btn-bedel-save');
    saveBtn.disabled = true;
    try {
      const res = await apiPost('saveAttendanceBatch', {
        LP_Bedel: state.session.LP,
        items: state.bedelDraft
      }, { blockerText: 'Guardando ausencias...' });
      state.bedelDraft = [];
      showToast(`Se guardaron ${res.savedCount} ausencia(s) en Presentismo.`, 'success');
      await renderBedelWorkspaceTab(main);
    } catch (err) {
      showToast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });
}

/* =========================================================================
 * 11. PRESENTISMO · VISTA DE ADMIN
 * ========================================================================= */

async function renderPresentismoAdminTab(main) {
  const overview = await apiPost('getAttendanceOverview', {}, { blockerText: 'Cargando presentismo...' });
  state.cache.attendanceOverview = overview;
  const aulas = overview.classrooms || [];
  const bedelUsers = overview.bedelUsers || [];
  const defaultDate = (overview.availableDates && overview.availableDates[0]) || getTodayDateInputValue();

  if (!state.selectedAttendanceAulaId) {
    main.innerHTML = `
      <div class="stack-md">
        ${renderSectionHeader('11. Presentismo')}

        <div class="card stack-md">
          <div class="card-title" style="margin:0;">Informe de ausentismo por fecha</div>
          <form id="attendance-date-form" class="row-gap" style="align-items:flex-end;">
            <div class="field" style="min-width:170px;">
              <label for="att-rep-fecha">Fecha</label>
              <input id="att-rep-fecha" type="date" value="${escapeAttr(defaultDate)}" required />
            </div>
            <div class="field" style="min-width:220px;">
              <label for="att-rep-alcance">Aula</label>
              <select id="att-rep-alcance">
                <option value="ALL">Todas las aulas</option>
                ${aulas.map(a => `
                  <option value="${escapeAttr(a.ID_Aula)}">Aula ${escapeHtml(a.Nombre_Aula)} (${escapeHtml(a.Especialidad)})</option>
                `).join('')}
              </select>
            </div>
            <button type="submit" class="btn btn-primary">Ver informe por fecha</button>
          </form>
        </div>

        <div class="card stack-md">
          <div class="card-title" style="margin:0;">Aulas</div>
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px;">
            ${aulas.map(a => `
              <button type="button" class="card stack-sm home-card-btn" data-att-aula="${escapeAttr(a.ID_Aula)}">
                <div class="item-title">Aula ${escapeHtml(a.Nombre_Aula)}</div>
                <div class="item-meta">Especialidad: <strong>${escapeHtml(a.Especialidad)}</strong></div>
                <div class="item-meta">Bedel: <strong>${escapeHtml(a.Nombre_Bedel || 'Sin asignar')}</strong></div>
                <div class="item-meta">Sub-bedel: <strong>${escapeHtml(a.Nombre_Subbedel || 'Sin asignar')}</strong></div>
                <div class="item-meta">Ausencias: <strong>${a.totalAusencias}</strong></div>
              </button>
            `).join('') || '<div class="item-meta">No hay aulas cargadas.</div>'}
          </div>
        </div>
      </div>
    `;

    bindBackToHomeButtons(main);

    document.getElementById('attendance-date-form').addEventListener('submit', e => {
      e.preventDefault();
      const fecha = document.getElementById('att-rep-fecha').value;
      const idAula = document.getElementById('att-rep-alcance').value;
      openAttendanceByDateModal(fecha, idAula);
    });

    main.querySelectorAll('[data-att-aula]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedAttendanceAulaId = btn.dataset.attAula;
        renderCurrentTab();
      });
    });
    return;
  }

  const detail = await apiPost('getAttendanceClassroomDetail', { ID_Aula: state.selectedAttendanceAulaId }, { blockerText: 'Cargando ausencias del aula...' });
  const aula = detail.classroom;
  const records = detail.records || [];
  const studentsSummary = detail.studentsSummary || [];
  const defaultAulaDate = (records[0] && records[0].Fecha) || getTodayDateInputValue();

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader(`11. Presentismo · Aula ${aula.Nombre_Aula} (${aula.Especialidad})`, {
        backAction: true,
        backId: 'btn-back-att-aulas',
        backLabel: 'Volver a Aulas de Presentismo'
      })}

      <div class="card">
        <div class="row-gap" style="justify-content:space-between;">
          <div>
            <div><strong>Bedel:</strong> ${escapeHtml(aula.Nombre_Bedel || 'Sin asignar')} ${aula.LP_Bedel ? `(LP ${escapeHtml(aula.LP_Bedel)})` : ''}</div>
            <div><strong>Sub-bedel:</strong> ${escapeHtml(aula.Nombre_Subbedel || 'Sin asignar')} ${aula.LP_Subbedel ? `(LP ${escapeHtml(aula.LP_Subbedel)})` : ''}</div>
          </div>
          <div class="row-gap">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-assign-bedel">Asignar Bedel</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-assign-subbedel">Asignar Sub-bedel</button>
          </div>
        </div>
      </div>

      <div class="card stack-md">
        <div class="card-title" style="margin:0;">Informe por fecha de esta aula</div>
        <div class="row-gap" style="align-items:flex-end;">
          <div class="field" style="min-width:170px;">
            <label for="aula-att-date">Fecha</label>
            <input id="aula-att-date" type="date" value="${escapeAttr(defaultAulaDate)}" />
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-aula-att-date">Consultar fecha</button>
        </div>
      </div>

      <div class="card stack-md">
        <div class="card-title" style="margin:0;">Aspirantes registrados con ausencias (clic para ver acumulado y exportar)</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>LP</th>
                <th>Apellido y Nombre</th>
                <th>Acumulado de faltas</th>
                <th>Última fecha</th>
              </tr>
            </thead>
            <tbody>
              ${studentsSummary.map(s => `
                <tr class="clickable" data-open-student-att="${escapeAttr(s.LP)}">
                  <td>${escapeHtml(s.LP)}</td>
                  <td><strong>${escapeHtml(s.Apellido_Nombre)}</strong></td>
                  <td><span class="badge badge-warn">${s.totalFaltas}</span></td>
                  <td>${escapeHtml(s.ultimaFecha || '-')}</td>
                </tr>
              `).join('') || '<tr><td colspan="4">Sin aspirantes con ausencias en esta aula.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card stack-md">
        <div class="card-title" style="margin:0;">Detalle de ausencias a lo largo de los días (${records.length})</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>LP</th>
                <th>Apellido y Nombre</th>
                <th>Motivo</th>
              </tr>
            </thead>
            <tbody>
              ${records.map(r => `
                <tr class="clickable" data-open-student-att="${escapeAttr(r.LP)}">
                  <td>${escapeHtml(r.Fecha)}</td>
                  <td>${escapeHtml(r.LP)}</td>
                  <td>${escapeHtml(r.Apellido_Nombre)}</td>
                  <td>${escapeHtml(r.Motivo)}</td>
                </tr>
              `).join('') || '<tr><td colspan="4">No hay ausencias registradas en esta aula.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-back-att-aulas').addEventListener('click', () => {
    state.selectedAttendanceAulaId = '';
    renderCurrentTab();
  });

  document.getElementById('btn-assign-bedel').addEventListener('click', () => {
    openAssignBedelModal(aula, 'bedel', bedelUsers, () => renderCurrentTab());
  });

  document.getElementById('btn-assign-subbedel').addEventListener('click', () => {
    openAssignBedelModal(aula, 'subbedel', bedelUsers, () => renderCurrentTab());
  });

  document.getElementById('btn-aula-att-date').addEventListener('click', () => {
    const f = document.getElementById('aula-att-date').value;
    openAttendanceByDateModal(f, aula.ID_Aula);
  });

  main.querySelectorAll('[data-open-student-att]').forEach(el => {
    el.addEventListener('click', () => {
      openStudentAttendanceModal(el.dataset.openStudentAtt);
    });
  });
}

function openAssignBedelModal(aula, slot, bedelUsers, onSaved) {
  const isSub = slot === 'subbedel';
  const title = isSub ? `Asignar Sub-bedel · Aula ${aula.Nombre_Aula}` : `Asignar Bedel · Aula ${aula.Nombre_Aula}`;
  const currentLp = isSub ? aula.LP_Subbedel : aula.LP_Bedel;

  openModal(title, `
    <form id="assign-bedel-form" class="stack-md">
      <div class="field">
        <label for="bedel-user-select">Usuario registrado con rol bedel</label>
        <select id="bedel-user-select" name="LP_Bedel">
          <option value="">-- Sin asignar --</option>
          ${bedelUsers.map(u => `
            <option value="${escapeAttr(u.LP)}" ${u.LP === currentLp ? 'selected' : ''}>
              ${escapeHtml(u.Apellido)}, ${escapeHtml(u.Nombre)} (LP ${escapeHtml(u.LP)})
            </option>
          `).join('')}
        </select>
      </div>
      <div class="row-gap">
        <button type="submit" class="btn btn-primary" id="btn-save-bedel-assign">Guardar asignación</button>
      </div>
    </form>
  `);

  document.getElementById('assign-bedel-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('btn-save-bedel-assign');
    btn.disabled = true;
    const selectedLp = document.getElementById('bedel-user-select').value;
    try {
      await apiPost('assignClassroomBedel', {
        ID_Aula: aula.ID_Aula,
        slot,
        LP_Bedel: selectedLp
      }, { blockerText: 'Guardando asignación...' });
      closeModal();
      showToast('Asignación guardada.', 'success');
      if (typeof onSaved === 'function') onSaved();
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
    }
  });
}

async function openAttendanceByDateModal(fecha, idAula = 'ALL') {
  openModal('Informe de Ausentismo por Fecha', '<div class="card">Generando informe...</div>');
  try {
    const data = await apiPost('getAttendanceByDateReport', { fecha, ID_Aula: idAula }, { blockerText: 'Consultando fecha...' });
    const recs = data.records || [];
    const headers = ['Fecha', 'LP', 'Apellido y Nombre', 'Aula', 'Motivo'];
    const exportRows = recs.map(r => [r.Fecha, r.LP, r.Apellido_Nombre, r.Nombre_Aula, r.Motivo]);
    const extraLines = [
      `Fecha consultada: ${data.fecha}`,
      `Alcance: ${data.Nombre_Aula}`,
      `Total de ausencias: ${recs.length}`
    ];
    const safeBase = `Ausentismo_${data.fecha}_${data.Nombre_Aula}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

    openModal(`Ausentismo · ${data.fecha} · ${data.Nombre_Aula}`, `
      <div class="stack-md">
        <div class="row-gap" style="justify-content:space-between;">
          <div class="item-meta">Ausencias registradas: <strong>${recs.length}</strong></div>
          <div class="row-gap">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-date-excel">Exportar Excel</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-date-pdf">Exportar PDF</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>LP</th>
                <th>Apellido y Nombre</th>
                <th>Aula</th>
                <th>Motivo</th>
              </tr>
            </thead>
            <tbody>
              ${recs.map(r => `
                <tr>
                  <td>${escapeHtml(r.Fecha)}</td>
                  <td>${escapeHtml(r.LP)}</td>
                  <td>${escapeHtml(r.Apellido_Nombre)}</td>
                  <td>${escapeHtml(r.Nombre_Aula)}</td>
                  <td>${escapeHtml(r.Motivo)}</td>
                </tr>
              `).join('') || '<tr><td colspan="5">No hay ausencias registradas para esa fecha.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `);

    document.getElementById('btn-exp-date-excel').addEventListener('click', () => {
      exportTableToExcel(safeBase, [...getSchoolHeaderLines(), ...extraLines], headers, exportRows);
    });
    document.getElementById('btn-exp-date-pdf').addEventListener('click', () => {
      exportTableToPdf(`Informe de Ausentismo (${data.fecha})`, [...getSchoolHeaderLines(), ...extraLines], headers, exportRows);
    });
  } catch (err) {
    openModal('Error', `<div class="card">${escapeHtml(err.message)}</div>`);
  }
}

async function openStudentAttendanceModal(lp) {
  openModal('Detalle de Ausencias del Aspirante', '<div class="card">Consultando historial...</div>');
  try {
    const data = await apiPost('getStudentAttendanceDetail', { LP: lp }, { blockerText: 'Consultando faltas...' });
    const st = data.student || {};
    const recs = data.records || [];
    const fullName = `${st.Apellido || ''}${st.Apellido && st.Nombre ? ', ' : ''}${st.Nombre || ''}`.trim() || `LP ${lp}`;

    const headers = ['Fecha', 'LP', 'Apellido y Nombre', 'Aula', 'Motivo'];
    const exportRows = recs.map(r => [r.Fecha, r.LP, r.Apellido_Nombre || fullName, r.Nombre_Aula, r.Motivo]);
    const extraLines = [
      `Aspirante: ${fullName} · LP ${lp}`,
      `Aula: ${st.Nombre_Aula || '-'} · Especialidad: ${st.Especialidad || '-'}`,
      `Acumulado de faltas: ${data.totalFaltas}`
    ];
    const safeBase = `Ausencias_${fullName}_${lp}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

    openModal(`${fullName} · LP ${lp}`, `
      <div class="stack-md">
        <div class="card">
          <div class="row-gap" style="justify-content:space-between;">
            <div>
              <div><strong>Acumulado de faltas:</strong> <span class="badge badge-warn">${data.totalFaltas}</span></div>
              <div class="item-meta" style="margin-top:4px;">Aula: ${escapeHtml(st.Nombre_Aula || '-')} · Especialidad: ${escapeHtml(st.Especialidad || '-')}</div>
            </div>
            <div class="row-gap">
              <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-st-att-excel">Exportar Excel</button>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-st-att-pdf">Exportar PDF</button>
            </div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Aula</th>
                <th>Motivo</th>
              </tr>
            </thead>
            <tbody>
              ${recs.map(r => `
                <tr>
                  <td>${escapeHtml(r.Fecha)}</td>
                  <td>${escapeHtml(r.Nombre_Aula)}</td>
                  <td>${escapeHtml(r.Motivo)}</td>
                </tr>
              `).join('') || '<tr><td colspan="3">El aspirante no registra ausencias.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `);

    document.getElementById('btn-exp-st-att-excel').addEventListener('click', () => {
      exportTableToExcel(safeBase, [...getSchoolHeaderLines(), ...extraLines], headers, exportRows);
    });
    document.getElementById('btn-exp-st-att-pdf').addEventListener('click', () => {
      exportTableToPdf(`Detalle de Ausencias · ${fullName} (LP ${lp})`, [...getSchoolHeaderLines(), ...extraLines], headers, exportRows);
    });
  } catch (err) {
    openModal('Error', `<div class="card">${escapeHtml(err.message)}</div>`);
  }
}

/* =========================================================================
 * 9. CHAPERO
 * ========================================================================= */

function getHoursConfig(cfg = {}) {
  const count = Math.min(12, Math.max(1, parseInt(cfg.Horas_Por_Dia || '6', 10) || 6));
  const hours = [];
  for (let i = 1; i <= count; i++) {
    hours.push({
      numero: i,
      horario: String(cfg['Horario_Hora_' + i] || '').trim()
    });
  }
  return { count, hours };
}

async function renderChaperoTab(main) {
  const [classrooms, subjects, assignments, users, cfg] = await Promise.all([
    apiPost('listClassrooms', {}, { block: false }),
    apiPost('listSubjects', {}, { block: false }),
    apiPost('listAssignments', {}, { block: false }),
    apiPost('listUsers', {}, { block: false }),
    apiPost('getConfig', {}, { block: false })
  ]);

  state.cache.classrooms = classrooms;
  state.cache.subjects = subjects;
  state.cache.assignments = assignments;
  state.cache.users = users;
  state.cache.config = cfg;

  const activeClassrooms = classrooms.filter(c => String(c.Activa || 'SI').toUpperCase() === 'SI');

  if (!state.selectedChaperoAulaId) {
    main.innerHTML = `
      <div class="stack-md">
        ${renderSectionHeader('9. Chapero · Selección de Aula')}
        <div class="card">
          <div class="item-meta">Seleccioná un aula para visualizar o editar su grilla horaria de lunes a viernes.</div>
        </div>
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px;">
          ${activeClassrooms.map(c => `
            <button type="button" class="card stack-sm home-card-btn" data-chapero-aula="${escapeAttr(c.ID_Aula)}">
              <div class="item-title">Aula ${escapeHtml(c.Nombre_Aula)}</div>
              <div class="item-meta">${escapeHtml(c.Especialidad)}</div>
            </button>
          `).join('') || '<div class="card">No hay aulas activas cargadas.</div>'}
        </div>
      </div>
    `;

    bindBackToHomeButtons(main);
    main.querySelectorAll('[data-chapero-aula]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.selectedChaperoAulaId = btn.dataset.chaperoAula;
        renderCurrentTab();
      });
    });
    return;
  }

  const aula = classrooms.find(c => c.ID_Aula === state.selectedChaperoAulaId);
  if (!aula) {
    state.selectedChaperoAulaId = '';
    return renderChaperoTab(main);
  }

  const slots = await apiPost('getChaperoForAula', { ID_Aula: aula.ID_Aula }, { blockerText: 'Cargando horarios del aula...' });
  const slotMap = {};
  (slots || []).forEach(s => {
    slotMap[`${s.Dia}::${s.Hora}`] = s.ID_Materia;
  });

  const esp = aula.Especialidad;
  const eligibleSubjects = subjects
    .filter(m => String(m.Activa || 'SI').toUpperCase() === 'SI' && (!esp || String(m[esp] || 'SI').toUpperCase() === 'SI'))
    .sort((a, b) => String(a.Nombre_Materia || '').localeCompare(String(b.Nombre_Materia || ''), 'es'));

  const userMap = {};
  users.forEach(u => { userMap[u.LP] = u; });

  const profBySubject = {};
  assignments
    .filter(a => a.ID_Aula === aula.ID_Aula)
    .forEach(a => {
      const p = userMap[a.LP_Profesor];
      if (p) profBySubject[a.ID_Materia] = p.Apellido;
    });

  const { count, hours } = getHoursConfig(cfg);

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader(`9. Chapero · Aula ${aula.Nombre_Aula} (${aula.Especialidad})`, {
        backAction: true,
        backId: 'btn-back-chapero-aulas',
        backLabel: 'Volver a Aulas'
      })}

      <div class="card row-gap" style="justify-content:space-between;">
        <div class="item-meta">
          <strong>${count}</strong> horas diarias configuradas · Especialidad: <strong>${escapeHtml(aula.Especialidad)}</strong>
        </div>
        <div class="row-gap">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-export-chapero-pdf">Exportar PDF</button>
          <button type="button" class="btn btn-success btn-sm" id="btn-save-chapero">Guardar Horarios</button>
        </div>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Hora / Horario</th>
                ${CHAPERO_DAYS.map(d => `<th>${escapeHtml(d)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${hours.map(h => `
                <tr>
                  <td>
                    <div><strong>${h.numero}ª Hora</strong></div>
                    ${h.horario ? `<div class="item-meta">${escapeHtml(h.horario)}</div>` : ''}
                  </td>
                  ${CHAPERO_DAYS.map(dia => {
                    const selectedMatId = slotMap[`${dia}::${h.numero}`] || '';
                    const profApellido = selectedMatId && profBySubject[selectedMatId] ? profBySubject[selectedMatId] : '';
                    return `
                      <td>
                        <select class="chapero-select" data-dia="${escapeAttr(dia)}" data-hora="${h.numero}">
                          <option value="">-- Libre --</option>
                          ${eligibleSubjects.map(m => `
                            <option value="${escapeAttr(m.ID_Materia)}" ${selectedMatId === m.ID_Materia ? 'selected' : ''}>
                              ${escapeHtml(m.Nombre_Materia)}
                            </option>
                          `).join('')}
                        </select>
                        <div class="chapero-prof-hint">${profApellido ? `Prof. ${escapeHtml(profApellido)}` : (selectedMatId ? 'Sin profesor asignado' : '')}</div>
                      </td>
                    `;
                  }).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('btn-back-chapero-aulas').addEventListener('click', () => {
    state.selectedChaperoAulaId = '';
    renderCurrentTab();
  });

  main.querySelectorAll('.chapero-select').forEach(sel => {
    sel.addEventListener('change', () => {
      const matId = sel.value;
      const hint = sel.parentElement.querySelector('.chapero-prof-hint');
      if (!hint) return;
      if (!matId) {
        hint.textContent = '';
      } else if (profBySubject[matId]) {
        hint.textContent = `Prof. ${profBySubject[matId]}`;
      } else {
        hint.textContent = 'Sin profesor asignado';
      }
    });
  });

  document.getElementById('btn-save-chapero').addEventListener('click', async () => {
    const saveBtn = document.getElementById('btn-save-chapero');
    saveBtn.disabled = true;
    const gridSlots = [];
    main.querySelectorAll('.chapero-select').forEach(sel => {
      if (sel.value) {
        gridSlots.push({
          Dia: sel.dataset.dia,
          Hora: Number(sel.dataset.hora),
          ID_Materia: sel.value
        });
      }
    });

    try {
      await apiPost('saveChaperoForAula', { ID_Aula: aula.ID_Aula, slots: gridSlots }, { blockerText: 'Guardando chapero...' });
      showToast('Horarios del aula guardados.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      saveBtn.disabled = false;
    }
  });

  document.getElementById('btn-export-chapero-pdf').addEventListener('click', () => {
    const matMap = {};
    eligibleSubjects.forEach(m => { matMap[m.ID_Materia] = m.Nombre_Materia; });

    const currentGrid = {};
    main.querySelectorAll('.chapero-select').forEach(sel => {
      currentGrid[`${sel.dataset.dia}::${sel.dataset.hora}`] = sel.value;
    });

    exportChaperoPdf(aula, hours, currentGrid, matMap, profBySubject, cfg);
  });
}

function exportChaperoPdf(aula, hours, currentGrid, matMap, profBySubject, cfg) {
  const win = window.open('', '_blank');
  if (!win) {
    showToast('Permití las ventanas emergentes para exportar a PDF.', 'error');
    return;
  }

  const inst = getInstitutionName(cfg);
  const ciclo = cfg.Ciclo_Lectivo || '';
  const escudo = String(cfg.Escudo || '').trim();
  const issuedAt = formatNowDateTime();

  const bodyRows = hours.map(h => {
    const cells = CHAPERO_DAYS.map(dia => {
      const matId = currentGrid[`${dia}::${h.numero}`] || '';
      if (!matId) return '<td class="empty-cell">—</td>';
      const matName = matMap[matId] || matId;
      const profApe = profBySubject[matId] || '';
      return `
        <td>
          <div class="mat-name">${escapeHtml(matName)}</div>
          ${profApe ? `<div class="prof-name">${escapeHtml(profApe)}</div>` : ''}
        </td>
      `;
    }).join('');

    return `
      <tr>
        <td class="hora-col">
          <strong>${h.numero}ª Hora</strong>
          ${h.horario ? `<div class="hora-range">${escapeHtml(h.horario)}</div>` : ''}
        </td>
        ${cells}
      </tr>
    `;
  }).join('');

  win.document.write(`
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8" />
      <title>Chapero · Aula ${escapeHtml(aula.Nombre_Aula)}</title>
      <style>
        @page { size: A4 landscape; margin: 10mm; }
        body { font-family: Arial, sans-serif; margin: 0; color: #0f172a; font-size: 11px; }
        .doc-header {
          border-bottom: 2px solid #0f172a;
          padding-bottom: 8px;
          margin-bottom: 8px;
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .doc-escudo { width: 42px; height: 42px; object-fit: contain; }
        .doc-inst { font-size: 15px; font-weight: bold; }
        .doc-sub { font-size: 10px; color: #475569; margin-top: 2px; }
        .aula-banner {
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          gap: 12px;
          background: #f1f5f9;
          border: 1px solid #cbd5e1;
          border-radius: 4px;
          padding: 6px 10px;
          margin-bottom: 10px;
          font-size: 11px;
        }
        table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        th, td { border: 1px solid #64748b; padding: 6px 7px; vertical-align: middle; text-align: center; word-wrap: break-word; }
        th { background: #e2e8f0; font-size: 11px; }
        .hora-col { width: 14%; background: #f8fafc; }
        .hora-range { font-size: 9.5px; color: #334155; margin-top: 2px; }
        .mat-name { font-weight: bold; font-size: 10.5px; }
        .prof-name { font-size: 9.5px; color: #334155; margin-top: 2px; }
        .empty-cell { color: #94a3b8; }
      </style>
    </head>
    <body>
      <div class="doc-header">
        ${escudo ? `<img class="doc-escudo" src="${escapeAttr(escudo)}" alt="Escudo" />` : ''}
        <div>
          <div class="doc-inst">${escapeHtml(inst)}</div>
          <div class="doc-sub">${ciclo ? `Ciclo Lectivo ${escapeHtml(ciclo)} · ` : ''}Emitido: ${escapeHtml(issuedAt)}</div>
        </div>
      </div>
      <div class="aula-banner">
        <div><strong>Chapero Semanal</strong></div>
        <div><strong>Aula:</strong> ${escapeHtml(aula.Nombre_Aula)}</div>
        <div><strong>Especialidad:</strong> ${escapeHtml(aula.Especialidad)}</div>
        <div><strong>Carga horaria:</strong> ${hours.length} horas diarias</div>
      </div>
      <table>
        <thead>
          <tr>
            <th class="hora-col">Horario</th>
            ${CHAPERO_DAYS.map(d => `<th>${escapeHtml(d)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
        </tbody>
      </table>
      <script>window.onload = function() { window.print(); };<\/script>
    </body>
    </html>
  `);
  win.document.close();
}

/* =========================================================================
 * 10. CARGA DE CALIFICACIONES
 * ========================================================================= */

function round3Client(num) {
  return Math.round((Number(num) + Number.EPSILON) * 1000) / 1000;
}

function parseGradeClient(val) {
  if (val === '' || val === null || val === undefined) return null;
  const s = String(val).trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  if (isNaN(n) || n < 1 || n > 10) return null;
  return round3Client(n);
}

function isValidGradeText(val) {
  const s = String(val === undefined || val === null ? '' : val).trim().replace(',', '.');
  if (s === '') return true;
  const n = Number(s);
  return !isNaN(n) && n >= 1 && n <= 10;
}

function avgClient(list) {
  const valid = (list || []).filter(v => v !== null && !isNaN(v));
  if (valid.length === 0) return '';
  return round3Client(valid.reduce((a, b) => a + b, 0) / valid.length);
}

function computeLiveRow(raw, subject, cfg) {
  const minAprob = Number((cfg && (cfg.Nota_Minima_Aprobacion || cfg.nota_minima_aprobacion)) || 6);
  const minParcial = Number((cfg && cfg.Parcial_Minimo_Promocion) || 4);
  const esPromocional = String(subject ? subject.Promocional : 'SI').toUpperCase() === 'SI';

  const p1n1 = parseGradeClient(raw.P1_N1);
  const p1n2 = parseGradeClient(raw.P1_N2);
  const p1rec = parseGradeClient(raw.P1_Rec);

  const p2n1 = parseGradeClient(raw.P2_N1);
  const p2n2 = parseGradeClient(raw.P2_N2);
  const p2rec = parseGradeClient(raw.P2_Rec);

  const finalVal = parseGradeClient(raw.FINAL);
  const recFinalVal = parseGradeClient(raw.REC_FINAL);

  const p1Inputs = p1rec !== null
    ? [p1n1, p1n2, p1rec].filter(v => v !== null)
    : [p1n1, p1n2].filter(v => v !== null);
  const promP1 = avgClient(p1Inputs);

  const p2Inputs = p2rec !== null
    ? [p2n1, p2n2, p2rec].filter(v => v !== null)
    : [p2n1, p2n2].filter(v => v !== null);
  const promP2 = avgClient(p2Inputs);

  let promedioParcial = '';
  if (promP1 !== '' && promP2 !== '') {
    promedioParcial = round3Client((Number(promP1) + Number(promP2)) / 2);
  } else if (promP1 !== '') {
    promedioParcial = round3Client(promP1);
  } else if (promP2 !== '') {
    promedioParcial = round3Client(promP2);
  }

  const hayAplazoParcial =
    (p1n1 !== null && p1n1 < minParcial) ||
    (p1n2 !== null && p1n2 < minParcial) ||
    (p2n1 !== null && p2n1 < minParcial) ||
    (p2n2 !== null && p2n2 < minParcial) ||
    (promP1 !== '' && Number(promP1) < minParcial) ||
    (promP2 !== '' && Number(promP2) < minParcial);

  const completosPeriodos = promP1 !== '' && promP2 !== '';
  const promociono =
    esPromocional &&
    completosPeriodos &&
    !hayAplazoParcial &&
    Number(promedioParcial) >= minAprob;

  const finalDesaprobado = finalVal !== null && finalVal < minAprob;
  const finalAprobado = finalVal !== null && finalVal >= minAprob;
  const recFinalDesaprobado = recFinalVal !== null && recFinalVal < minAprob;
  const recFinalAprobado = recFinalVal !== null && recFinalVal >= minAprob;

  let promedioGeneral = '';
  let promedioFinal = '';
  let condicion = 'Cursando';

  if (promociono) {
    condicion = 'Promocional';
    promedioGeneral = promedioParcial;
    promedioFinal = promedioParcial;
  } else {
    if (finalVal !== null && promedioParcial !== '') {
      promedioGeneral = round3Client((Number(promedioParcial) + finalVal) / 2);
    } else if (finalVal !== null) {
      promedioGeneral = round3Client(finalVal);
    }

    if (recFinalVal !== null) {
      const base = promedioGeneral !== ''
        ? Number(promedioGeneral)
        : (promedioParcial !== '' ? Number(promedioParcial) : null);
      promedioFinal = base !== null ? round3Client((base + recFinalVal) / 2) : round3Client(recFinalVal);
    } else if (promedioGeneral !== '') {
      promedioFinal = promedioGeneral;
    } else if (promedioParcial !== '') {
      promedioFinal = promedioParcial;
    }

    if (finalAprobado) {
      condicion = 'Aprobado (Final)';
    } else if (recFinalAprobado) {
      condicion = 'Aprobado (Rec. Final)';
    } else if (finalDesaprobado) {
      condicion = recFinalDesaprobado ? 'Desaprobado (Rec. Final)' : 'A Rec. Final';
    } else if (completosPeriodos) {
      condicion = 'A final';
    } else {
      condicion = 'Cursando';
    }
  }

  return {
    promP1,
    promP2,
    promedioParcial,
    promedioGeneral,
    promedioFinal,
    promFinal: promedioFinal,
    condicion,
    promociono,
    completosPeriodos
  };
}

function getGradePermissionsForRow(live, raw, subject, cfg, isAdmin, rowBaja) {
  const minAprob = Number((cfg && (cfg.Nota_Minima_Aprobacion || cfg.nota_minima_aprobacion)) || 6);
  const finalVal = parseGradeClient(raw.FINAL);

  if (!isAdmin || rowBaja || live.promociono) {
    return {
      finalEditable: false,
      recFinalEditable: false
    };
  }

  const finalEditable = live.completosPeriodos;
  const recFinalEditable = finalVal !== null && finalVal < minAprob;

  return {
    finalEditable,
    recFinalEditable
  };
}

function collectCurrentGradesTableData(container, fallbackRows, subjectObj, cfg) {
  const headers = [
    'LP',
    'Apellido y Nombre',
    'P1 N1',
    'P1 N2',
    'P1 Rec',
    'Prom P1',
    'P2 N1',
    'P2 N2',
    'P2 Rec',
    'Prom P2',
    'Prom Parcial',
    'FINAL',
    'Prom Gral',
    'Rec Final',
    'Prom Final',
    'Condición'
  ];
  const exportRows = [];

  container.querySelectorAll('tbody tr').forEach((tr, idx) => {
    const baseRow = fallbackRows[idx] || {};
    const raw = {};
    tr.querySelectorAll('input.grade-input:not([data-final]):not([data-rec-final])').forEach(inp => {
      raw[inp.dataset.f] = inp.value.trim();
    });
    const finInp = tr.querySelector('input.final-grade-input');
    const recFinInp = tr.querySelector('input.rec-final-grade-input');
    raw.FINAL = finInp ? finInp.value.trim() : String(baseRow.FINAL || '').trim();
    raw.REC_FINAL = recFinInp ? recFinInp.value.trim() : String(baseRow.REC_FINAL || '').trim();

    const live = computeLiveRow(raw, subjectObj, cfg);
    const fmt = v => (v === '' || v === null || v === undefined ? '-' : v);

    exportRows.push([
      baseRow.LP_Alumno || '',
      `${baseRow.Apellido || ''}, ${baseRow.Nombre || ''}`,
      fmt(raw.P1_N1),
      fmt(raw.P1_N2),
      raw.P1_Rec ? fmt(raw.P1_Rec) : '-',
      fmt(live.promP1),
      fmt(raw.P2_N1),
      fmt(raw.P2_N2),
      raw.P2_Rec ? fmt(raw.P2_Rec) : '-',
      fmt(live.promP2),
      fmt(live.promedioParcial),
      raw.FINAL ? fmt(raw.FINAL) : '-',
      fmt(live.promedioGeneral),
      raw.REC_FINAL ? fmt(raw.REC_FINAL) : '-',
      fmt(live.promedioFinal),
      live.condicion
    ]);
  });

  return { headers, exportRows };
}

async function renderGradesTab(main) {
  const isAdmin = String(state.session.Rol || '').toLowerCase() === 'admin';
  const isLocked = String(state.cache.config.Plataforma_Cerrada || 'NO').toUpperCase() === 'SI' && !isAdmin;

  let optionsHtml = '';
  let sectionTitle = '10. Carga de Calificaciones';
  let headerOpts = {};
  let selectLabel = 'Aula + Materia';

  if (isAdmin) {
    const [classrooms, subjects] = await Promise.all([
      apiPost('listClassrooms', {}, { block: false }),
      apiPost('listSubjects', {}, { block: false })
    ]);
    state.cache.classrooms = classrooms;
    state.cache.subjects = subjects;

    const activeClassrooms = classrooms.filter(c => String(c.Activa || 'SI').toUpperCase() === 'SI');

    if (!state.selectedGradesAulaId) {
      main.innerHTML = `
        <div class="stack-md">
          ${renderSectionHeader('10. Carga de Calificaciones · Selección de Aula')}
          <div class="card">
            <div class="item-meta">Seleccioná un aula para elegir la materia y cargar calificaciones.</div>
          </div>
          <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px;">
            ${activeClassrooms.map(c => `
              <button type="button" class="card stack-sm home-card-btn" data-grades-aula="${escapeAttr(c.ID_Aula)}">
                <div class="item-title">Aula ${escapeHtml(c.Nombre_Aula)}</div>
                <div class="item-meta">${escapeHtml(c.Especialidad)}</div>
              </button>
            `).join('') || '<div class="card">No hay aulas activas cargadas.</div>'}
          </div>
        </div>
      `;

      bindBackToHomeButtons(main);
      main.querySelectorAll('[data-grades-aula]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.selectedGradesAulaId = btn.dataset.gradesAula;
          renderCurrentTab();
        });
      });
      return;
    }

    const aula = classrooms.find(c => c.ID_Aula === state.selectedGradesAulaId);
    if (!aula) {
      state.selectedGradesAulaId = '';
      return renderGradesTab(main);
    }

    sectionTitle = `10. Carga de Calificaciones · Aula ${aula.Nombre_Aula} (${aula.Especialidad})`;
    headerOpts = {
      backAction: true,
      backId: 'btn-back-grades-aulas',
      backLabel: 'Volver a Aulas'
    };
    selectLabel = `Materia · Aula ${aula.Nombre_Aula}`;

    const esp = aula.Especialidad;
    const eligibleSubjects = subjects
      .filter(m => String(m.Activa || 'SI').toUpperCase() === 'SI' && (!esp || String(m[esp] || 'SI').toUpperCase() === 'SI'))
      .sort((a, b) => String(a.Nombre_Materia || '').localeCompare(String(b.Nombre_Materia || ''), 'es'));

    optionsHtml = eligibleSubjects.map(m => `
      <option value="${escapeAttr(aula.ID_Aula)}::${escapeAttr(m.ID_Materia)}">
        ${escapeHtml(m.Nombre_Materia)} (${escapeHtml(m.Regimen || 'Anual')})
      </option>
    `).join('');
  } else {
    const assignments = state.cache.assignments || [];
    const classrooms = state.cache.classrooms || [];
    const subjects = state.cache.subjects || [];
    const aulaMap = {};
    classrooms.forEach(c => { aulaMap[c.ID_Aula] = c.Nombre_Aula; });
    const matMap = {};
    subjects.forEach(m => { matMap[m.ID_Materia] = m.Nombre_Materia; });

    optionsHtml = assignments.map(a => `
      <option value="${escapeAttr(a.ID_Aula)}::${escapeAttr(a.ID_Materia)}">
        Aula ${escapeHtml(aulaMap[a.ID_Aula] || a.ID_Aula)} — ${escapeHtml(matMap[a.ID_Materia] || a.ID_Materia)}
      </option>
    `).join('');
  }

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader(sectionTitle, headerOpts)}
      <div class="card stack-md">
        <div class="card-title">${isAdmin ? 'Seleccionar Materia del Aula' : 'Seleccionar Curso Asignado'}</div>
        <div class="field">
          <label>${escapeHtml(selectLabel)}</label>
          <select id="prof-assignment-select">
            <option value="">Elegir...</option>
            ${optionsHtml}
          </select>
        </div>
      </div>
      <div id="prof-grades-sheet"></div>
    </div>
  `;

  bindBackToHomeButtons(main);

  const backGradesAulasBtn = document.getElementById('btn-back-grades-aulas');
  if (backGradesAulasBtn) {
    backGradesAulasBtn.addEventListener('click', () => {
      state.selectedGradesAulaId = '';
      renderCurrentTab();
    });
  }

  const sel = document.getElementById('prof-assignment-select');
  sel.addEventListener('change', async () => {
    const val = sel.value;
    const container = document.getElementById('prof-grades-sheet');
    if (!val) {
      container.innerHTML = '';
      return;
    }
    const [idAula, idMateria] = val.split('::');
    const subjectObj = (state.cache.subjects || []).find(m => m.ID_Materia === idMateria) || { Promocional: 'SI' };
    container.innerHTML = '<div class="card">Cargando planilla de alumnos activos...</div>';

    try {
      const resp = await apiPost('getGradesForAssignment', { ID_Aula: idAula, ID_Materia: idMateria }, { blockerText: 'Cargando planilla...' });
      const rows = (resp.rows || [])
        .filter(r => String(r.Estado || 'Alta').toLowerCase() !== 'baja')
        .sort((a, b) => sortByApellidoNombre({ Apellido: a.Apellido, Nombre: a.Nombre }, { Apellido: b.Apellido, Nombre: b.Nombre }));
      const meta = resp.meta || {};
      const effectiveSubject = Object.assign({}, subjectObj, meta.Promocional ? { Promocional: meta.Promocional } : {});
      state.profSelection = { idAula, idMateria, subject: effectiveSubject, meta, grades: rows };

      container.innerHTML = `
        <div class="card stack-md">
          <div class="row-gap" style="justify-content:space-between">
            <div>
              <div class="card-title" style="margin:0">Planilla (${rows.length} alumnos activos)</div>
              <div class="item-meta">Escuela: <strong>${escapeHtml(meta.instituto || getInstitutionName(state.cache.config))}</strong> · Aula: <strong>${escapeHtml(meta.Nombre_Aula || idAula)}</strong> · Materia: <strong>${escapeHtml(meta.Nombre_Materia || idMateria)}</strong> · Profesor: <strong>${escapeHtml(meta.Profesor || '')}</strong></div>
            </div>
            <div class="row-gap">
              <button type="button" class="btn btn-secondary btn-sm" id="btn-export-course-excel">Exportar Excel</button>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-export-course-pdf">Planilla Aula PDF</button>
              <button type="button" class="btn btn-success btn-sm" id="btn-save-all-grades" ${isLocked ? 'disabled' : ''}>
                Guardar Todo
              </button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>LP</th>
                  <th>Alumno</th>
                  <th>P1 N1</th>
                  <th>P1 N2</th>
                  <th>P1 Rec</th>
                  <th>Prom P1</th>
                  <th>P2 N1</th>
                  <th>P2 N2</th>
                  <th>P2 Rec</th>
                  <th>Prom P2</th>
                  <th>Prom Parcial</th>
                  <th>FINAL</th>
                  <th>Prom Gral</th>
                  <th>Rec Final</th>
                  <th>Prom Final</th>
                  <th>Condición</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((r, idx) => {
                  const rowBaja = String(r.Estado || '').toLowerCase() === 'baja';
                  const dis = isLocked || rowBaja ? 'disabled' : '';
                  const initRaw = {
                    P1_N1: r.P1_N1,
                    P1_N2: r.P1_N2,
                    P1_Rec: r.P1_Rec,
                    P2_N1: r.P2_N1,
                    P2_N2: r.P2_N2,
                    P2_Rec: r.P2_Rec,
                    FINAL: r.FINAL !== undefined && r.FINAL !== null ? r.FINAL : '',
                    REC_FINAL: r.REC_FINAL !== undefined && r.REC_FINAL !== null ? r.REC_FINAL : ''
                  };
                  const liveInit = computeLiveRow(initRaw, effectiveSubject, state.cache.config || {});
                  const perms = getGradePermissionsForRow(liveInit, initRaw, effectiveSubject, state.cache.config || {}, isAdmin, rowBaja);

                  const finalCellHtml = isAdmin
                    ? `<input class="grade-input final-grade-input" data-final="1" value="${escapeAttr(initRaw.FINAL)}" ${perms.finalEditable ? '' : 'disabled'} />`
                    : `<span>${initRaw.FINAL === '' ? '-' : escapeHtml(initRaw.FINAL)}</span>`;

                  const recFinalCellHtml = isAdmin
                    ? `<input class="grade-input rec-final-grade-input" data-rec-final="1" value="${escapeAttr(initRaw.REC_FINAL)}" ${perms.recFinalEditable ? '' : 'disabled'} />`
                    : `<span>${initRaw.REC_FINAL === '' ? '-' : escapeHtml(initRaw.REC_FINAL)}</span>`;

                  return `
                    <tr data-row-idx="${idx}">
                      <td>${escapeHtml(r.LP_Alumno)}</td>
                      <td>${escapeHtml(r.Apellido)}, ${escapeHtml(r.Nombre)}</td>
                      <td><input class="grade-input" data-f="P1_N1" value="${escapeAttr(r.P1_N1)}" ${dis} /></td>
                      <td><input class="grade-input" data-f="P1_N2" value="${escapeAttr(r.P1_N2)}" ${dis} /></td>
                      <td><input class="grade-input" data-f="P1_Rec" value="${escapeAttr(r.P1_Rec)}" ${dis} /></td>
                      <td class="cell-p1"><strong>${liveInit.promP1 === '' ? '-' : liveInit.promP1}</strong></td>
                      <td><input class="grade-input" data-f="P2_N1" value="${escapeAttr(r.P2_N1)}" ${dis} /></td>
                      <td><input class="grade-input" data-f="P2_N2" value="${escapeAttr(r.P2_N2)}" ${dis} /></td>
                      <td><input class="grade-input" data-f="P2_Rec" value="${escapeAttr(r.P2_Rec)}" ${dis} /></td>
                      <td class="cell-p2"><strong>${liveInit.promP2 === '' ? '-' : liveInit.promP2}</strong></td>
                      <td class="cell-pp"><strong>${liveInit.promedioParcial === '' ? '-' : liveInit.promedioParcial}</strong></td>
                      <td class="cell-final">${finalCellHtml}</td>
                      <td class="cell-pg"><strong>${liveInit.promedioGeneral === '' ? '-' : liveInit.promedioGeneral}</strong></td>
                      <td class="cell-rec-final">${recFinalCellHtml}</td>
                      <td class="cell-pf"><strong>${liveInit.promedioFinal === '' ? '-' : liveInit.promedioFinal}</strong></td>
                      <td class="cell-cond"><span class="badge badge-info">${escapeHtml(rowBaja ? 'Baja' : liveInit.condicion)}</span></td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;

      const recalcRow = tr => {
        const raw = {};
        tr.querySelectorAll('input.grade-input:not([data-final]):not([data-rec-final])').forEach(inp => {
          raw[inp.dataset.f] = inp.value;
        });
        const finInp = tr.querySelector('input.final-grade-input');
        const recFinInp = tr.querySelector('input.rec-final-grade-input');
        raw.FINAL = finInp ? finInp.value : '';
        raw.REC_FINAL = recFinInp ? recFinInp.value : '';

        const live = computeLiveRow(raw, effectiveSubject, state.cache.config || {});
        const perms = getGradePermissionsForRow(live, raw, effectiveSubject, state.cache.config || {}, isAdmin, false);

        if (isAdmin) {
          if (finInp) {
            finInp.disabled = !perms.finalEditable;
            if (!perms.finalEditable) {
              finInp.value = '';
              raw.FINAL = '';
            }
          }
          if (recFinInp) {
            recFinInp.disabled = !perms.recFinalEditable;
            if (!perms.recFinalEditable) {
              recFinInp.value = '';
              raw.REC_FINAL = '';
            }
          }
        }

        const finalLive = computeLiveRow(raw, effectiveSubject, state.cache.config || {});
        tr.querySelector('.cell-p1').innerHTML = `<strong>${finalLive.promP1 === '' ? '-' : finalLive.promP1}</strong>`;
        tr.querySelector('.cell-p2').innerHTML = `<strong>${finalLive.promP2 === '' ? '-' : finalLive.promP2}</strong>`;
        tr.querySelector('.cell-pp').innerHTML = `<strong>${finalLive.promedioParcial === '' ? '-' : finalLive.promedioParcial}</strong>`;
        tr.querySelector('.cell-pg').innerHTML = `<strong>${finalLive.promedioGeneral === '' ? '-' : finalLive.promedioGeneral}</strong>`;
        tr.querySelector('.cell-pf').innerHTML = `<strong>${finalLive.promedioFinal === '' ? '-' : finalLive.promedioFinal}</strong>`;
        tr.querySelector('.cell-cond').innerHTML = `<span class="badge badge-info">${escapeHtml(finalLive.condicion)}</span>`;
      };

      container.querySelectorAll('tbody tr').forEach(tr => {
        recalcRow(tr);
        tr.querySelectorAll('input.grade-input').forEach(inp => {
          inp.addEventListener('input', () => recalcRow(tr));
        });
      });

      const headerLines = [
        `Escuela: ${meta.instituto || getInstitutionName(state.cache.config)} · Ciclo Lectivo ${meta.cicloLectivo || state.cache.config.Ciclo_Lectivo || ''}`,
        `Aula: ${meta.Nombre_Aula || idAula}${meta.Especialidad ? ` (${meta.Especialidad})` : ''} · Materia: ${meta.Nombre_Materia || idMateria} · Profesor: ${meta.Profesor || ''}`
      ];
      const safeFile = `Calificaciones_${(meta.Nombre_Aula || idAula)}_${(meta.Nombre_Materia || idMateria)}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

      document.getElementById('btn-export-course-excel').addEventListener('click', () => {
        const { headers, exportRows } = collectCurrentGradesTableData(container, rows, effectiveSubject, state.cache.config || {});
        exportTableToExcel(safeFile, headerLines, headers, exportRows);
      });

      document.getElementById('btn-export-course-pdf').addEventListener('click', () => {
        exportAulaSinglePagePdf(container, rows, effectiveSubject, state.cache.config || {}, meta, idAula, idMateria);
      });

      document.getElementById('btn-save-all-grades').addEventListener('click', async () => {
        const saveBtn = document.getElementById('btn-save-all-grades');
        const items = [];
        let validationError = '';

        container.querySelectorAll('tbody tr').forEach((tr, i) => {
          if (validationError) return;
          if (String(rows[i].Estado || '').toLowerCase() === 'baja') return;

          const item = { ID_Aula: idAula, LP_Alumno: rows[i].LP_Alumno };
          tr.querySelectorAll('input.grade-input:not([data-final]):not([data-rec-final])').forEach(inp => {
            if (validationError) return;
            const rawVal = inp.value.trim();
            if (!isValidGradeText(rawVal)) {
              validationError = `Nota inválida (${rawVal}) en ${rows[i].Apellido}, ${rows[i].Nombre}. Debe estar entre 1 y 10.`;
              inp.focus();
              return;
            }
            item[inp.dataset.f] = rawVal.replace(',', '.');
          });
          if (validationError) return;

          if (isAdmin) {
            const finInp = tr.querySelector('input.final-grade-input');
            const recFinInp = tr.querySelector('input.rec-final-grade-input');
            const finVal = finInp && !finInp.disabled ? finInp.value.trim() : '';
            const recFinVal = recFinInp && !recFinInp.disabled ? recFinInp.value.trim() : '';
            if (!isValidGradeText(finVal)) {
              validationError = `Nota FINAL inválida (${finVal}) en ${rows[i].Apellido}, ${rows[i].Nombre}. Debe estar entre 1 y 10.`;
              if (finInp) finInp.focus();
              return;
            }
            if (!isValidGradeText(recFinVal)) {
              validationError = `Nota Rec. Final inválida (${recFinVal}) en ${rows[i].Apellido}, ${rows[i].Nombre}. Debe estar entre 1 y 10.`;
              if (recFinInp) recFinInp.focus();
              return;
            }
            item.FINAL = finVal.replace(',', '.');
            item.REC_FINAL = recFinVal.replace(',', '.');
          }
          items.push(item);
        });

        if (validationError) {
          showToast(validationError, 'error');
          return;
        }

        saveBtn.disabled = true;
        try {
          const res = await apiPost('saveGradesBatch', { ID_Materia: idMateria, items }, { blockerText: 'Guardando calificaciones...' });
          showToast(`Calificaciones guardadas (${res.count} registros).`, 'success');
          sel.dispatchEvent(new Event('change'));
        } catch (err) {
          showToast(err.message, 'error');
          saveBtn.disabled = false;
        }
      });
    } catch (err) {
      container.innerHTML = `<div class="card">Error: ${escapeHtml(err.message)}</div>`;
    }
  });
}

function exportAulaSinglePagePdf(container, rows, subjectObj, cfg, meta, idAula, idMateria) {
  const win = window.open('', '_blank');
  if (!win) {
    showToast('Permití las ventanas emergentes para exportar a PDF.', 'error');
    return;
  }

  const inst = getInstitutionName(cfg);
  const escudo = String(cfg.Escudo || '').trim();
  const issuedAt = formatNowDateTime();
  const fmt = v => (v === '' || v === null || v === undefined ? '-' : v);

  const bodyRows = [];
  container.querySelectorAll('tbody tr').forEach((tr, idx) => {
    const baseRow = rows[idx] || {};
    const raw = {};
    tr.querySelectorAll('input.grade-input:not([data-final]):not([data-rec-final])').forEach(inp => {
      raw[inp.dataset.f] = inp.value.trim();
    });
    const finInp = tr.querySelector('input.final-grade-input');
    const recFinInp = tr.querySelector('input.rec-final-grade-input');
    raw.FINAL = finInp ? finInp.value.trim() : String(baseRow.FINAL || '').trim();
    raw.REC_FINAL = recFinInp ? recFinInp.value.trim() : String(baseRow.REC_FINAL || '').trim();
    const live = computeLiveRow(raw, subjectObj, cfg);

    bodyRows.push(`
      <tr>
        <td>${idx + 1}</td>
        <td>${escapeHtml(baseRow.LP_Alumno || '')}</td>
        <td>${escapeHtml(`${baseRow.Apellido || ''}, ${baseRow.Nombre || ''}`)}</td>
        <td class="num">${escapeHtml(fmt(raw.P1_N1))}</td>
        <td class="num">${escapeHtml(fmt(raw.P1_N2))}</td>
        <td class="num">${escapeHtml(raw.P1_Rec ? fmt(raw.P1_Rec) : '-')}</td>
        <td class="num prom-p1-col"><strong>${escapeHtml(fmt(live.promP1))}</strong></td>
        <td class="num p2-n1-col">${escapeHtml(fmt(raw.P2_N1))}</td>
        <td class="num">${escapeHtml(fmt(raw.P2_N2))}</td>
        <td class="num">${escapeHtml(raw.P2_Rec ? fmt(raw.P2_Rec) : '-')}</td>
        <td class="num"><strong>${escapeHtml(fmt(live.promP2))}</strong></td>
        <td class="num"><strong>${escapeHtml(fmt(live.promedioParcial))}</strong></td>
        <td class="num"><strong>${escapeHtml(raw.FINAL ? fmt(raw.FINAL) : '-')}</strong></td>
        <td class="num"><strong>${escapeHtml(fmt(live.promedioGeneral))}</strong></td>
        <td class="num"><strong>${escapeHtml(raw.REC_FINAL ? fmt(raw.REC_FINAL) : '-')}</strong></td>
        <td class="num"><strong>${escapeHtml(fmt(live.promedioFinal))}</strong></td>
      </tr>
    `);
  });

  win.document.write(`
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8" />
      <title>Planilla Aula · ${escapeHtml(meta.Nombre_Materia || idMateria)}</title>
      <style>
        @page { size: A4 landscape; margin: 10mm; }
        body { font-family: Arial, sans-serif; margin: 0; color: #0f172a; font-size: 9.5px; }
        .full-banner {
          width: 100%;
          border-bottom: 2px solid #0f172a;
          padding-bottom: 6px;
          margin-bottom: 6px;
          display: flex;
          align-items: center;
          gap: 10px;
        }
        .banner-escudo { width: 38px; height: 38px; object-fit: contain; }
        .banner-title { font-size: 14px; font-weight: bold; }
        .banner-sub { font-size: 9px; color: #475569; }
        .course-meta {
          display: flex;
          flex-wrap: wrap;
          justify-content: space-between;
          gap: 10px;
          padding: 5px 8px;
          background: #f1f5f9;
          border: 1px solid #cbd5e1;
          border-radius: 4px;
          margin-bottom: 8px;
          font-size: 10px;
        }
        table { width: 100%; border-collapse: collapse; font-size: 9px; }
        th, td { border: 1px solid #64748b; padding: 3px 4px; }
        th { background: #e2e8f0; text-align: left; }
        .num { text-align: center; }
        .prom-p1-col { border-right: 2px solid #0f172a; }
        .p2-n1-col { border-left: 2px solid #0f172a; }
        .signature-box {
          margin-top: 20px;
          display: flex;
          justify-content: flex-end;
        }
        .signature-line {
          width: 240px;
          border-top: 1px solid #0f172a;
          padding-top: 4px;
          text-align: center;
          font-size: 10px;
        }
      </style>
    </head>
    <body>
      <div class="full-banner">
        ${escudo ? `<img class="banner-escudo" src="${escapeAttr(escudo)}" alt="Escudo" />` : ''}
        <div>
          <div class="banner-title">${escapeHtml(inst)}</div>
          <div class="banner-sub">Emitido: ${escapeHtml(issuedAt)}</div>
        </div>
      </div>
      <div class="course-meta">
        <div><strong>Aula:</strong> ${escapeHtml(meta.Nombre_Aula || idAula)} ${meta.Especialidad ? `(${escapeHtml(meta.Especialidad)})` : ''}</div>
        <div><strong>Asignatura:</strong> ${escapeHtml(meta.Nombre_Materia || idMateria)}</div>
        <div><strong>Profesor:</strong> ${escapeHtml(meta.Profesor || '')}</div>
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>LP</th>
            <th>Apellido y Nombre</th>
            <th class="num">P1 N1</th>
            <th class="num">P1 N2</th>
            <th class="num">P1 Rec</th>
            <th class="num prom-p1-col">Prom P1</th>
            <th class="num p2-n1-col">P2 N1</th>
            <th class="num">P2 N2</th>
            <th class="num">P2 Rec</th>
            <th class="num">Prom P2</th>
            <th class="num">Prom Parcial</th>
            <th class="num">FINAL</th>
            <th class="num">Prom Gral</th>
            <th class="num">Rec Final</th>
            <th class="num">Prom Final</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRows.join('') || '<tr><td colspan="16">Sin alumnos activos.</td></tr>'}
        </tbody>
      </table>
      <div class="signature-box">
        <div class="signature-line">Firma del profesor</div>
      </div>
      <script>window.onload = function() { window.print(); };<\/script>
    </body>
    </html>
  `);
  win.document.close();
}

/* =========================================================================
 * 7. REPORTES
 * ========================================================================= */

function getFailedPeriodsForReportRow(row) {
  const minAplazo = Number((state.cache.config && state.cache.config.Parcial_Minimo_Promocion) || 4);
  const p1Raw = row.Prom_P1;
  const p2Raw = row.Prom_P2;
  const p1Num = (p1Raw !== '' && p1Raw !== null && p1Raw !== undefined && !isNaN(Number(p1Raw))) ? Number(p1Raw) : null;
  const p2Num = (p2Raw !== '' && p2Raw !== null && p2Raw !== undefined && !isNaN(Number(p2Raw))) ? Number(p2Raw) : null;

  const failed = [];
  if (p1Num !== null && p1Num < minAplazo) {
    failed.push(`Prom. Período 1: ${p1Num}`);
  }
  if (p2Num !== null && p2Num < minAplazo) {
    failed.push(`Prom. Período 2: ${p2Num}`);
  }
  return failed;
}

function buildAplazadosList(data) {
  if (Array.isArray(data.aplazados) && data.aplazados.length > 0) {
    return data.aplazados.slice().sort(sortByApellidoNombre);
  }
  const sourceRows = Array.isArray(data.promocionalesAFinal) ? data.promocionalesAFinal : [];
  const grouped = new Map();

  sourceRows.forEach(r => {
    const failed = getFailedPeriodsForReportRow(r);
    if (failed.length === 0) return;

    const lpKey = String(r.LP || '').trim();
    if (!grouped.has(lpKey)) {
      grouped.set(lpKey, {
        LP: r.LP,
        Nombre: r.Nombre,
        Apellido: r.Apellido,
        items: []
      });
    }
    grouped.get(lpKey).items.push({
      Nombre_Aula: r.Nombre_Aula || '-',
      Nombre_Materia: r.Nombre_Materia || '-',
      Profesor: r.Profesor || 'Sin asignar',
      Nota_Aplazada: failed.join(' · ')
    });
  });

  return Array.from(grouped.values()).sort(sortByApellidoNombre);
}

async function renderReportsTab(main) {
  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('7. Reportes Académicos')}
      <div class="subtabs" id="report-subtabs">
        <button type="button" class="subtab-btn ${state.activeReportSubtab === 'promocionales' ? 'active' : ''}" data-rsub="promocionales">Promocionales a Final</button>
        <button type="button" class="subtab-btn ${state.activeReportSubtab === 'aplazados' ? 'active' : ''}" data-rsub="aplazados">Aplazados</button>
        <button type="button" class="subtab-btn ${state.activeReportSubtab === 'merito' ? 'active' : ''}" data-rsub="merito">Orden de Mérito</button>
        <button type="button" class="subtab-btn ${state.activeReportSubtab === 'dragoneantes' ? 'active' : ''}" data-rsub="dragoneantes">Dragoneantes</button>
        <button type="button" class="subtab-btn ${state.activeReportSubtab === 'faltantes' ? 'active' : ''}" data-rsub="faltantes">Notas Faltantes</button>
        <button type="button" class="subtab-btn ${state.activeReportSubtab === 'bajas' ? 'active' : ''}" data-rsub="bajas">Bajas</button>
      </div>
      <div id="report-output" class="stack-md"><div class="card">Calculando reporte...</div></div>
    </div>
  `;

  bindBackToHomeButtons(main);

  const data = await apiPost('getReports', {}, { blockerText: 'Generando reportes...' });
  state.cache.reports = data;

  const paintSubtab = () => {
    document.querySelectorAll('#report-subtabs .subtab-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.rsub === state.activeReportSubtab);
    });
    const out = document.getElementById('report-output');
    let headers = [];
    let rows = [];
    let fileBaseName = `Reporte_${state.activeReportSubtab}`;
    let reportTitle = '';

    if (state.activeReportSubtab === 'promocionales') {
      const list = data.promocionalesAFinal || [];
      reportTitle = 'Promocionales a Final';
      headers = ['#', 'LP', 'Apellido', 'Nombre', 'Aula', 'Especialidad', 'Materia', 'Profesor', 'Prom P1', 'Prom P2', 'Condición'];
      rows = list.map((r, i) => [
        i + 1,
        r.LP,
        r.Apellido,
        r.Nombre,
        r.Nombre_Aula,
        r.Especialidad,
        r.Nombre_Materia,
        r.Profesor || 'Sin asignar',
        r.Prom_P1 || '-',
        r.Prom_P2 || '-',
        r.Condicion || 'A final'
      ]);
    } else if (state.activeReportSubtab === 'aplazados') {
      const list = buildAplazadosList(data);
      reportTitle = 'Aplazados';
      headers = ['#', 'LP', 'Apellido, Nombre', 'Aula', 'Materia', 'Profesor', 'Nota Aplazada'];
      rows = list.map((r, i) => {
        const items = r.items || [];
        const apellidoNombre = `${r.Apellido || ''}${r.Apellido && r.Nombre ? ', ' : ''}${r.Nombre || ''}`.trim();
        return [
          i + 1,
          r.LP,
          apellidoNombre,
          items.map(it => it.Nombre_Aula || '-').join('\n'),
          items.map(it => it.Nombre_Materia || '-').join('\n'),
          items.map(it => it.Profesor || 'Sin asignar').join('\n'),
          items.map(it => it.Nota_Aplazada || '-').join('\n')
        ];
      });
    } else if (state.activeReportSubtab === 'merito') {
      const list = data.ordenMerito || [];
      reportTitle = 'Orden de Mérito';
      headers = ['Puesto', 'LP', 'Apellido', 'Nombre', 'Aula', 'Especialidad', 'Promedio Final', 'Materias'];
      rows = list.map(r => [
        r.Puesto,
        r.LP,
        r.Apellido,
        r.Nombre,
        r.Nombre_Aula,
        r.Especialidad,
        r.Promedio_Final !== undefined && r.Promedio_Final !== '' ? r.Promedio_Final : r.Promedio_General,
        r.Materias_Evaluadas
      ]);
    } else if (state.activeReportSubtab === 'dragoneantes') {
      const list = data.dragoneantes || [];
      reportTitle = 'Dragoneantes (1er Período)';
      headers = ['Puesto', 'LP', 'Apellido', 'Nombre', 'Aula', 'Especialidad', 'Promedio 1er Período', 'Materias P1'];
      rows = list.map(r => [r.Puesto, r.LP, r.Apellido, r.Nombre, r.Nombre_Aula, r.Especialidad, r.Promedio_P1, r.Materias_P1]);
    } else if (state.activeReportSubtab === 'faltantes') {
      const mapLabels = {
        P1_N1: '1ª Nota del 1er Período',
        P1_N2: '2ª Nota del 1er Período',
        P2_N1: '1ª Nota del 2do Período',
        P2_N2: '2ª Nota del 2do Período',
        FINAL: 'Nota de Final',
        REC_FINAL: 'Recuperatorio de Final'
      };
      const selectedField = mapLabels[state.selectedMissingGrade] ? state.selectedMissingGrade : 'P1_N1';
      const list = (data.faltantesPorNota && data.faltantesPorNota[selectedField]) || [];
      fileBaseName = `Faltantes_${selectedField}`;
      reportTitle = `Notas Faltantes - ${mapLabels[selectedField]}`;
      headers = ['#', 'LP', 'Apellido', 'Nombre', 'Aula', 'Especialidad', 'Materia', 'Profesor', 'Nota Faltante'];
      rows = list.map((r, i) => [i + 1, r.LP, r.Apellido, r.Nombre, r.Nombre_Aula, r.Especialidad, r.Nombre_Materia, r.Profesor || 'Sin asignar', mapLabels[selectedField]]);
    } else if (state.activeReportSubtab === 'bajas') {
      const list = data.bajas || [];
      reportTitle = 'Aspirantes de Baja';
      headers = ['#', 'LP', 'Apellido', 'Nombre', 'Género', 'Especialidad', 'Aula'];
      rows = list.map((r, i) => [i + 1, r.LP, r.Apellido, r.Nombre, r.Genero || '-', r.Especialidad || '-', r.Nombre_Aula || r.ID_Aula || '-']);
    }

    const pg = paginateArray(rows, state.reportPage, PAGE_SIZE_30);
    state.reportPage = pg.page;

    const filterSelectorHtml = state.activeReportSubtab === 'faltantes' ? `
      <div class="field">
        <label>Elegir nota a controlar</label>
        <select id="select-missing-grade">
          <option value="P1_N1" ${state.selectedMissingGrade === 'P1_N1' ? 'selected' : ''}>1ª Nota del 1er Período</option>
          <option value="P1_N2" ${state.selectedMissingGrade === 'P1_N2' ? 'selected' : ''}>2ª Nota del 1er Período</option>
          <option value="P2_N1" ${state.selectedMissingGrade === 'P2_N1' ? 'selected' : ''}>1ª Nota del 2do Período</option>
          <option value="P2_N2" ${state.selectedMissingGrade === 'P2_N2' ? 'selected' : ''}>2ª Nota del 2do Período</option>
          <option value="FINAL" ${state.selectedMissingGrade === 'FINAL' ? 'selected' : ''}>Nota de Final</option>
          <option value="REC_FINAL" ${state.selectedMissingGrade === 'REC_FINAL' ? 'selected' : ''}>Recuperatorio de Final</option>
        </select>
      </div>
    ` : '';

    out.innerHTML = `
      <div class="card stack-md">
        <div class="row-gap" style="justify-content:space-between">
          <div class="card-title" style="margin:0">${escapeHtml(reportTitle)} (${rows.length})</div>
          <div class="row-gap">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-excel">Exportar Excel</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-exp-pdf">Exportar PDF</button>
          </div>
        </div>
        ${filterSelectorHtml}
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${pg.slice.map(r => `
                <tr>${r.map(c => `<td>${formatMultilineCellHtml(c)}</td>`).join('')}</tr>
              `).join('') || `<tr><td colspan="${headers.length}">Sin registros para mostrar.</td></tr>`}
            </tbody>
          </table>
        </div>
        <div id="report-pagination-slot"></div>
      </div>
    `;

    const pgSlot = document.getElementById('report-pagination-slot');
    pgSlot.innerHTML = renderPaginationControls('rep-pg-bar', pg.page, pg.totalPages, pg.totalItems);
    bindPaginationControls(pgSlot, pg.page, pg.totalPages, nextP => {
      state.reportPage = nextP;
      paintSubtab();
    });

    const missSel = document.getElementById('select-missing-grade');
    if (missSel) {
      missSel.addEventListener('change', e => {
        state.selectedMissingGrade = e.target.value;
        state.reportPage = 1;
        paintSubtab();
      });
    }

    bindExportButtons(fileBaseName, reportTitle, headers, rows);
  };

  document.querySelectorAll('#report-subtabs .subtab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.activeReportSubtab = btn.dataset.rsub;
      state.reportPage = 1;
      paintSubtab();
    });
  });

  paintSubtab();
}

function getSchoolHeaderLines() {
  const inst = getInstitutionName(state.cache.config);
  const ciclo = state.cache.config.Ciclo_Lectivo || '';
  return [
    ciclo ? `${inst} · Ciclo Lectivo ${ciclo}` : inst,
    `Fecha y hora de emisión: ${formatNowDateTime()}`
  ];
}

function exportTableToExcel(fileBaseName, headerLines, headers, rows) {
  const metaRowsHtml = (headerLines || [])
    .map(line => `<tr><td colspan="${Math.max(1, headers.length)}"><strong>${escapeHtml(line)}</strong></td></tr>`)
    .join('');

  const tableHtml = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
    <head><meta charset="UTF-8" /></head>
    <body>
      <table border="1">
        <thead>
          ${metaRowsHtml}
          <tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
        </thead>
        <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${formatMultilineCellExcel(c)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </body>
    </html>
  `;
  const blob = new Blob([tableHtml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileBaseName}.xls`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportTableToPdf(reportTitle, headerLines, headers, rows) {
  const win = window.open('', '_blank');
  if (!win) {
    showToast('Permití las ventanas emergentes para exportar a PDF.', 'error');
    return;
  }

  const inst = getInstitutionName(state.cache.config);
  const escudo = String((state.cache.config && state.cache.config.Escudo) || '').trim();
  const chunks = [];
  for (let i = 0; i < rows.length; i += PAGE_SIZE_30) {
    chunks.push(rows.slice(i, i + PAGE_SIZE_30));
  }
  if (chunks.length === 0) chunks.push([]);

  const pagesHtml = chunks.map((chunk, pageIdx) => {
    const breakStyle = pageIdx < chunks.length - 1 ? 'page-break-after: always;' : '';
    const extraMeta = (headerLines || []).slice(1).map(l => `<div class="meta-line">${escapeHtml(l)}</div>`).join('');
    return `
      <section class="rep-page" style="${breakStyle}">
        <div class="doc-header">
          <div class="brand-row">
            ${escudo ? `<img class="doc-escudo" src="${escapeAttr(escudo)}" alt="Escudo" />` : ''}
            <div>
              <div class="doc-inst">${escapeHtml(inst)}</div>
              <h2>${escapeHtml(reportTitle)}</h2>
            </div>
          </div>
          ${extraMeta}
          <div class="meta-line">Página ${pageIdx + 1} de ${chunks.length}</div>
        </div>
        <table>
          <thead><tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
          <tbody>
            ${chunk.map(r => `<tr class="keep-row">${r.map(c => `<td>${formatMultilineCellHtml(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">Sin registros.</td></tr>`}
          </tbody>
        </table>
      </section>
    `;
  }).join('');

  win.document.write(`
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8" />
      <title>${escapeHtml(reportTitle)}</title>
      <style>
        @page { size: A4 portrait; margin: 12mm; }
        body { font-family: Arial, sans-serif; margin: 0; color: #0f172a; }
        .doc-header { border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; }
        .brand-row { display: flex; align-items: center; gap: 10px; }
        .doc-escudo { width: 40px; height: 40px; object-fit: contain; }
        .doc-inst { font-size: 13px; font-weight: bold; }
        .meta-line { font-size: 11px; color: #334155; margin-top: 2px; }
        h2 { margin: 2px 0 0 0; font-size: 16px; }
        table { width: 100%; border-collapse: collapse; font-size: 11px; }
        thead { display: table-header-group; }
        tr.keep-row { break-inside: avoid; page-break-inside: avoid; }
        th, td { border: 1px solid #cbd5e1; padding: 5px 7px; text-align: left; vertical-align: top; }
        th { background: #f1f5f9; }
      </style>
    </head>
    <body>
      ${pagesHtml}
      <script>window.onload = function() { window.print(); };<\/script>
    </body>
    </html>
  `);
  win.document.close();
}

function bindExportButtons(fileBaseName, reportTitle, headers, rows) {
  const headerLines = getSchoolHeaderLines();
  const excelBtn = document.getElementById('btn-exp-excel');
  if (excelBtn) {
    excelBtn.addEventListener('click', () => exportTableToExcel(fileBaseName, headerLines, headers, rows));
  }

  const pdfBtn = document.getElementById('btn-exp-pdf');
  if (pdfBtn) {
    pdfBtn.addEventListener('click', () => exportTableToPdf(reportTitle, headerLines, headers, rows));
  }
}

/* =========================================================================
 * 8. CONFIGURACIÓN
 * ========================================================================= */

function estimateBase64Bytes(dataUrl) {
  const idx = String(dataUrl || '').indexOf(',');
  if (idx === -1) return 0;
  const b64 = dataUrl.slice(idx + 1);
  return Math.floor((b64.length * 3) / 4);
}

function compressShieldFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No se seleccionó ningún archivo.'));
    if (!ALLOWED_SHIELD_TYPES.includes(file.type)) {
      return reject(new Error('Formato no permitido. Solo se aceptan PNG, JPG o WEBP.'));
    }
    if (file.size > MAX_SHIELD_RAW_BYTES) {
      return reject(new Error('El archivo supera el límite máximo de 5 MB.'));
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('El archivo está dañado o no se pudo leer.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('La imagen seleccionada está dañada o corrupta.'));
      img.onload = () => {
        try {
          const dimSteps = [220, 160, 128, 96];
          let finalDataUrl = '';
          let finalW = img.width;
          let finalH = img.height;

          for (let d = 0; d < dimSteps.length; d++) {
            const maxDim = dimSteps[d];
            let w = img.width;
            let h = img.height;
            if (w > maxDim || h > maxDim) {
              if (w >= h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
              } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
              }
            }

            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            if (file.type === 'image/png') {
              const pngUrl = canvas.toDataURL('image/png');
              if (pngUrl.length <= MAX_SHIELD_CELL_CHARS) {
                finalDataUrl = pngUrl;
                finalW = w;
                finalH = h;
                break;
              }
            }

            const mimes = ['image/webp', 'image/jpeg'];
            for (let m = 0; m < mimes.length; m++) {
              let quality = 0.85;
              while (quality >= 0.35) {
                const candidate = canvas.toDataURL(mimes[m], quality);
                if (candidate.length <= MAX_SHIELD_CELL_CHARS) {
                  finalDataUrl = candidate;
                  finalW = w;
                  finalH = h;
                  break;
                }
                quality -= 0.1;
              }
              if (finalDataUrl) break;
            }
            if (finalDataUrl) break;
          }

          if (!finalDataUrl || finalDataUrl.length > MAX_SHIELD_CELL_CHARS) {
            return reject(new Error('El escudo sigue siendo demasiado pesado para guardarse en la planilla. Probá con una imagen más simple.'));
          }

          resolve({
            dataUrl: finalDataUrl,
            bytes: estimateBase64Bytes(finalDataUrl),
            width: finalW,
            height: finalH
          });
        } catch (_) {
          reject(new Error('No se pudo comprimir el escudo.'));
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function renderConfigTab(main) {
  const cfg = await apiPost('getConfig', {}, { blockerText: 'Cargando configuración...' });
  state.cache.config = cfg;
  persistBranding(cfg);
  applyBrandingUI(cfg);

  let currentShield = String(cfg.Escudo || '').trim();
  let shieldRemoved = false;
  const { count: initialHoursCount } = getHoursConfig(cfg);

  const renderHoursFieldsHtml = (numHours, sourceCfg) => {
    const list = [];
    for (let i = 1; i <= numHours; i++) {
      const val = String(sourceCfg['Horario_Hora_' + i] || '').trim();
      list.push(`
        <div class="field" style="min-width:170px;">
          <label>Horario ${i}ª Hora</label>
          <input name="Horario_Hora_${i}" value="${escapeAttr(val)}" placeholder="Ej. 07:30 - 08:15" />
        </div>
      `);
    }
    return list.join('');
  };

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('8. Configuración, Horarios, Exportación y Blanqueo')}
      <form id="config-form" class="card stack-md">
        <div class="card-title">Parámetros Globales e Identidad Institucional</div>
        <div class="field">
          <label>Plataforma_Cerrada (bloquea carga de profesores)</label>
          <select name="Plataforma_Cerrada">
            <option value="NO" ${cfg.Plataforma_Cerrada === 'NO' ? 'selected' : ''}>NO (Abierta)</option>
            <option value="SI" ${cfg.Plataforma_Cerrada === 'SI' ? 'selected' : ''}>SI (Cerrada)</option>
          </select>
        </div>
        <div class="row-gap">
          <div class="field">
            <label>Ciclo_Lectivo</label>
            <input name="Ciclo_Lectivo" value="${escapeAttr(cfg.Ciclo_Lectivo || '2026')}" />
          </div>
          <div class="field">
            <label>Nota_Minima_Aprobacion</label>
            <input name="Nota_Minima_Aprobacion" value="${escapeAttr(cfg.Nota_Minima_Aprobacion || '6')}" />
          </div>
          <div class="field">
            <label>Parcial_Minimo_Promocion</label>
            <input name="Parcial_Minimo_Promocion" value="${escapeAttr(cfg.Parcial_Minimo_Promocion || '4')}" />
          </div>
        </div>
        <div class="field">
          <label>Nombre_Instituto (máx. 80 caracteres)</label>
          <input name="Nombre_Instituto" maxlength="80" value="${escapeAttr(getInstitutionName(cfg))}" />
        </div>

        <div class="field">
          <label>Mensaje de Recuperación de Contraseña (popup en Login)</label>
          <textarea name="Mensaje_Recuperacion" rows="2">${escapeHtml(getRecoveryMessage(cfg))}</textarea>
        </div>

        <div class="card stack-md" style="background:var(--bg);">
          <div class="card-title" style="margin:0;">Horarios del Chapero</div>
          <div class="field" style="max-width:220px;">
            <label for="cfg-horas-dia">Cantidad de horas por día</label>
            <input id="cfg-horas-dia" name="Horas_Por_Dia" type="number" min="1" max="12" value="${initialHoursCount}" />
          </div>
          <div id="cfg-horarios-list" class="row-gap">
            ${renderHoursFieldsHtml(initialHoursCount, cfg)}
          </div>
        </div>

        <div class="field">
          <label>Escudo Institucional (PNG, JPG o WEBP · máx. 5 MB)</label>
          <div class="row-gap">
            <input id="shield-file-input" type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" />
            <button type="button" class="btn btn-danger-outline btn-sm" id="btn-clear-shield">Borrar escudo</button>
          </div>
          <div id="shield-preview-wrap" class="escudo-preview-box" style="margin-top:6px;">
            <img id="shield-preview-img" class="escudo-preview-img ${currentShield ? '' : 'hidden'}" ${currentShield ? `src="${escapeAttr(currentShield)}"` : ''} alt="Vista previa escudo" />
            <div id="shield-preview-info" class="item-meta">
              ${currentShield ? `Escudo cargado (${Math.round(estimateBase64Bytes(currentShield) / 1024)} KB)` : 'Sin escudo cargado (se mostrará solo el nombre institucional).'}
            </div>
          </div>
        </div>

        <div class="row-gap">
          <button type="submit" class="btn btn-primary" id="btn-save-config">Guardar Configuración</button>
        </div>
      </form>

      <div class="card stack-md" style="border-color: var(--primary-hover)">
        <div class="card-title">Exportar Datos por Aula (Actas en PDF)</div>
        <p class="item-meta">Ingresá para elegir un aula y exportar en un único PDF las actas de todas sus materias (excluyendo aspirantes en estado <strong>Baja</strong>).</p>
        <div>
          <button type="button" class="btn btn-primary" id="btn-go-export-aulas">Exportar Datos</button>
        </div>
      </div>

      <div class="card stack-md" style="border-color: var(--danger)">
        <div class="card-title" style="color: #fca5a5">Blanqueo Anual de Ciclo</div>
        <p class="item-meta">Borra todos los registros de <strong>Alumnos</strong>, <strong>Calificaciones</strong> y <strong>Presentismo</strong>, conservando Usuarios, Aulas, Materias, Asignaciones, Chapero y Configuración.</p>
        <div class="field">
          <label>Escribí <strong>BLANQUEAR</strong> para confirmar</label>
          <input id="blanqueo-confirm" type="text" placeholder="BLANQUEAR" />
        </div>
        <button type="button" class="btn btn-danger" id="btn-blanqueo">Ejecutar Blanqueo Anual</button>
      </div>
    </div>
  `;

  bindBackToHomeButtons(main);

  document.getElementById('btn-go-export-aulas').addEventListener('click', () => {
    switchTab('exportar-aulas');
  });

  const horasDiaInput = document.getElementById('cfg-horas-dia');
  const horariosListWrap = document.getElementById('cfg-horarios-list');
  horasDiaInput.addEventListener('input', () => {
    const nextCount = Math.min(12, Math.max(1, parseInt(horasDiaInput.value || '1', 10) || 1));
    const snapshot = Object.assign({}, cfg);
    horariosListWrap.querySelectorAll('input').forEach(inp => {
      snapshot[inp.name] = inp.value;
    });
    horariosListWrap.innerHTML = renderHoursFieldsHtml(nextCount, snapshot);
  });

  const fileInp = document.getElementById('shield-file-input');
  const prevImg = document.getElementById('shield-preview-img');
  const prevInfo = document.getElementById('shield-preview-info');

  fileInp.addEventListener('change', async () => {
    const file = fileInp.files && fileInp.files[0];
    if (!file) return;
    try {
      const comp = await compressShieldFile(file);
      currentShield = comp.dataUrl;
      shieldRemoved = false;
      prevImg.src = comp.dataUrl;
      prevImg.classList.remove('hidden');
      prevInfo.textContent = `Listo para guardar (${comp.width}x${comp.height}px · ${Math.max(1, Math.round(comp.bytes / 1024))} KB comprimidos).`;
      showToast('Escudo validado y comprimido.', 'success');
    } catch (err) {
      fileInp.value = '';
      showToast(err.message, 'error');
    }
  });

  document.getElementById('btn-clear-shield').addEventListener('click', () => {
    currentShield = '';
    shieldRemoved = true;
    fileInp.value = '';
    prevImg.removeAttribute('src');
    prevImg.classList.add('hidden');
    prevInfo.textContent = 'Escudo marcado para borrar al guardar.';
  });

  document.getElementById('config-form').addEventListener('submit', async e => {
    e.preventDefault();
    const saveBtn = document.getElementById('btn-save-config');
    saveBtn.disabled = true;
    const rawForm = Object.fromEntries(new FormData(e.target).entries());
    rawForm.Nombre_Instituto = String(rawForm.Nombre_Instituto || '').trim().slice(0, 80);
    rawForm.Mensaje_Recuperacion = String(rawForm.Mensaje_Recuperacion || '').trim() || DEFAULT_RECOVERY_MSG;
    rawForm.Horas_Por_Dia = String(Math.min(12, Math.max(1, parseInt(rawForm.Horas_Por_Dia || '6', 10) || 6)));
    rawForm.Escudo = currentShield;
    rawForm.borrarEscudo = shieldRemoved;

    try {
      const updated = await apiPost('saveConfig', { config: rawForm }, { blockerText: 'Guardando configuración...' });
      state.cache.config = updated;
      persistBranding(updated);
      applyBrandingUI(updated);
      showToast('Configuración actualizada.', 'success');
      renderCurrentTab();
    } catch (err) {
      showToast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });

  document.getElementById('btn-blanqueo').addEventListener('click', async () => {
    const blqBtn = document.getElementById('btn-blanqueo');
    blqBtn.disabled = true;
    const txt = document.getElementById('blanqueo-confirm').value.trim();
    try {
      await apiPost('blanqueoAnual', { confirmText: txt }, { blockerText: 'Ejecutando blanqueo anual...' });
      document.getElementById('blanqueo-confirm').value = '';
      showToast('Blanqueo anual ejecutado con éxito.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      blqBtn.disabled = false;
    }
  });
}

async function renderExportClassroomsTab(main) {
  const [classrooms, subjects] = await Promise.all([
    apiPost('listClassrooms', {}, { block: false }),
    apiPost('listSubjects', {}, { block: false })
  ]);
  state.cache.classrooms = classrooms;
  state.cache.subjects = subjects;

  const activeClassrooms = classrooms.filter(c => String(c.Activa || 'SI').toUpperCase() === 'SI');

  main.innerHTML = `
    <div class="stack-md">
      ${renderSectionHeader('8. Exportar Datos · Selección de Aula', {
        backAction: true,
        backId: 'btn-back-to-config',
        backLabel: 'Volver a Configuración'
      })}

      <div class="card">
        <div class="item-meta">Tocá un aula para generar y exportar en PDF las actas de todas sus materias activas (una página por materia, sin aspirantes de Baja).</div>
      </div>

      <div id="export-aula-progress" class="card stack-sm hidden">
        <div style="display:flex; justify-content:space-between; font-size:13px;">
          <span id="export-aula-status">Preparando exportación...</span>
          <strong id="export-aula-pct">0%</strong>
        </div>
        <div style="width:100%; height:10px; background:rgba(148,163,184,0.25); border-radius:999px; overflow:hidden;">
          <div id="export-aula-bar" style="width:0%; height:100%; background:var(--primary); transition:width 0.25s ease;"></div>
        </div>
      </div>

      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px;">
        ${activeClassrooms.map(c => `
          <button type="button" class="card stack-sm home-card-btn" data-export-aula-id="${escapeAttr(c.ID_Aula)}">
            <div class="item-title">Aula ${escapeHtml(c.Nombre_Aula)}</div>
            <div class="item-meta">${escapeHtml(c.Especialidad)}</div>
          </button>
        `).join('') || '<div class="card">No hay aulas activas cargadas.</div>'}
      </div>
    </div>
  `;

  document.getElementById('btn-back-to-config').addEventListener('click', () => {
    switchTab('config');
  });

  const allAulaBtns = main.querySelectorAll('[data-export-aula-id]');
  allAulaBtns.forEach(btn => {
    btn.addEventListener('click', async () => {
      const idAula = btn.dataset.exportAulaId;
      const aula = activeClassrooms.find(c => c.ID_Aula === idAula);
      if (!aula) return;

      const progWrap = document.getElementById('export-aula-progress');
      const progBar = document.getElementById('export-aula-bar');
      const progPct = document.getElementById('export-aula-pct');
      const progStatus = document.getElementById('export-aula-status');

      const setProgress = (pct, msg) => {
        const safePct = Math.max(0, Math.min(100, Math.round(pct)));
        progBar.style.width = safePct + '%';
        progPct.textContent = safePct + '%';
        if (msg) progStatus.textContent = msg;
      };

      allAulaBtns.forEach(b => { b.disabled = true; });
      progWrap.classList.remove('hidden');
      setProgress(5, `Preparando materias del Aula ${aula.Nombre_Aula}...`);

      try {
        await exportSingleAulaAllSubjectsPdf(aula, subjects, state.cache.config || {}, setProgress);
        setProgress(100, `Actas del Aula ${aula.Nombre_Aula} listas.`);
        showToast(`Actas del Aula ${aula.Nombre_Aula} generadas.`, 'success');
      } catch (err) {
        setProgress(0, 'Error al exportar el aula.');
        showToast(err.message, 'error');
      } finally {
        allAulaBtns.forEach(b => { b.disabled = false; });
      }
    });
  });
}

async function exportSingleAulaAllSubjectsPdf(aula, allSubjects, cfg, onProgress = null) {
  const esp = aula.Especialidad;
  const eligibleSubjects = (allSubjects || [])
    .filter(m => String(m.Activa || 'SI').toUpperCase() === 'SI' && (!esp || String(m[esp] || 'SI').toUpperCase() === 'SI'))
    .sort((a, b) => String(a.Nombre_Materia || '').localeCompare(String(b.Nombre_Materia || ''), 'es'));

  if (eligibleSubjects.length === 0) {
    throw new Error(`No hay materias activas configuradas para la especialidad ${esp || 'del aula'}.`);
  }

  const win = window.open('', '_blank');
  if (!win) {
    throw new Error('Permití las ventanas emergentes para exportar el PDF del aula.');
  }
  win.document.write('<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Generando actas...</title></head><body style="font-family:Arial,sans-serif;padding:24px;">Generando actas del aula, por favor esperá...</body></html>');

  const inst = getInstitutionName(cfg);
  const ciclo = cfg.Ciclo_Lectivo || '';
  const escudo = String(cfg.Escudo || '').trim();
  const actas = [];

  try {
    for (let i = 0; i < eligibleSubjects.length; i++) {
      const mat = eligibleSubjects[i];
      if (onProgress) {
        const pct = 10 + Math.round((i / eligibleSubjects.length) * 75);
        onProgress(pct, `Consultando ${mat.Nombre_Materia} (${i + 1}/${eligibleSubjects.length})...`);
      }

      const resp = await apiPost(
        'getGradesForAssignment',
        { ID_Aula: aula.ID_Aula, ID_Materia: mat.ID_Materia },
        { block: false }
      );
      const meta = resp.meta || {};
      const rows = (resp.rows || [])
        .filter(r => String(r.Estado || 'Alta').toLowerCase() !== 'baja')
        .sort((a, b) => sortByApellidoNombre({ Apellido: a.Apellido, Nombre: a.Nombre }, { Apellido: b.Apellido, Nombre: b.Nombre }));

      actas.push({
        instituto: meta.instituto || inst,
        cicloLectivo: meta.cicloLectivo || ciclo,
        Nombre_Aula: meta.Nombre_Aula || aula.Nombre_Aula,
        Especialidad: meta.Especialidad || aula.Especialidad || '',
        Nombre_Materia: meta.Nombre_Materia || mat.Nombre_Materia,
        Profesor: meta.Profesor || 'Sin asignar',
        alumnos: rows.map(r => ({
          LP: r.LP_Alumno,
          Apellido_Nombre: `${r.Apellido || ''}, ${r.Nombre || ''}`,
          P1_N1: r.P1_N1,
          P1_N2: r.P1_N2,
          P1_Rec: r.P1_Rec,
          Prom_P1: r.Prom_P1,
          P2_N1: r.P2_N1,
          P2_N2: r.P2_N2,
          P2_Rec: r.P2_Rec,
          Prom_P2: r.Prom_P2,
          Promedio_Parcial: r.Promedio_Parcial,
          FINAL: r.FINAL,
          Promedio_General: r.Promedio_General,
          REC_FINAL: r.REC_FINAL,
          Prom_Final: r.Promedio_Final !== undefined ? r.Promedio_Final : r.Prom_Final,
          Condicion: r.Condicion,
          Estado: r.Estado
        }))
      });
    }
  } catch (err) {
    try { win.close(); } catch (_) {}
    throw err;
  }

  if (onProgress) onProgress(90, 'Armando documento PDF...');

  const fmtCell = val => (val === '' || val === null || val === undefined ? '-' : val);
  const issuedAt = formatNowDateTime();

  const pagesHtml = actas.map((acta, idx) => {
    const pageBreakStyle = idx < actas.length - 1 ? 'page-break-after: always;' : '';
    return `
      <div class="acta-page" style="${pageBreakStyle}">
        <div class="acta-header">
          <div class="brand-row">
            ${escudo ? `<img class="doc-escudo" src="${escapeAttr(escudo)}" alt="Escudo" />` : ''}
            <div>
              <div class="instituto">${escapeHtml(acta.instituto)}${acta.cicloLectivo ? ` · Ciclo Lectivo ${escapeHtml(acta.cicloLectivo)}` : ''}</div>
              <div class="emitido">Emitido: ${escapeHtml(issuedAt)} · Hoja ${idx + 1} de ${actas.length}</div>
            </div>
          </div>
          <div class="meta-grid">
            <div><strong>Aula:</strong> ${escapeHtml(acta.Nombre_Aula)} (${escapeHtml(acta.Especialidad)})</div>
            <div><strong>Materia:</strong> ${escapeHtml(acta.Nombre_Materia)}</div>
            <div><strong>Profesor:</strong> ${escapeHtml(acta.Profesor)}</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>LP</th>
              <th>Apellido y Nombre</th>
              <th class="num">P1 N1</th>
              <th class="num">P1 N2</th>
              <th class="num">P1 Rec</th>
              <th class="num">Prom P1</th>
              <th class="num">P2 N1</th>
              <th class="num">P2 N2</th>
              <th class="num">P2 Rec</th>
              <th class="num">Prom P2</th>
              <th class="num">Prom Parcial</th>
              <th class="num">FINAL</th>
              <th class="num">Prom Gral</th>
              <th class="num">Rec Final</th>
              <th class="num">Prom Final</th>
              <th>Condición</th>
            </tr>
          </thead>
          <tbody>
            ${acta.alumnos.map((al, aIdx) => `
              <tr>
                <td>${aIdx + 1}</td>
                <td>${escapeHtml(al.LP)}</td>
                <td>${escapeHtml(al.Apellido_Nombre)}</td>
                <td class="num">${escapeHtml(fmtCell(al.P1_N1))}</td>
                <td class="num">${escapeHtml(fmtCell(al.P1_N2))}</td>
                <td class="num">${escapeHtml(al.P1_Rec ? fmtCell(al.P1_Rec) : '-')}</td>
                <td class="num"><strong>${escapeHtml(fmtCell(al.Prom_P1))}</strong></td>
                <td class="num">${escapeHtml(fmtCell(al.P2_N1))}</td>
                <td class="num">${escapeHtml(fmtCell(al.P2_N2))}</td>
                <td class="num">${escapeHtml(al.P2_Rec ? fmtCell(al.P2_Rec) : '-')}</td>
                <td class="num"><strong>${escapeHtml(fmtCell(al.Prom_P2))}</strong></td>
                <td class="num"><strong>${escapeHtml(fmtCell(al.Promedio_Parcial))}</strong></td>
                <td class="num"><strong>${escapeHtml(al.FINAL ? fmtCell(al.FINAL) : '-')}</strong></td>
                <td class="num"><strong>${escapeHtml(fmtCell(al.Promedio_General))}</strong></td>
                <td class="num"><strong>${escapeHtml(al.REC_FINAL ? fmtCell(al.REC_FINAL) : '-')}</strong></td>
                <td class="num"><strong>${escapeHtml(fmtCell(al.Prom_Final))}</strong></td>
                <td>${escapeHtml(fmtCell(al.Condicion))}</td>
              </tr>
            `).join('') || '<tr><td colspan="17">Sin alumnos activos en esta aula.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  }).join('');

  win.document.open();
  win.document.write(`
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8" />
      <title>Actas Aula ${escapeHtml(aula.Nombre_Aula)} · ${escapeHtml(inst)}</title>
      <style>
        @page { size: A4 landscape; margin: 10mm; }
        body { font-family: Arial, sans-serif; margin: 0; color: #0f172a; }
        .acta-header { border-bottom: 2px solid #0f172a; padding-bottom: 6px; margin-bottom: 8px; }
        .brand-row { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
        .doc-escudo { width: 38px; height: 38px; object-fit: contain; }
        .instituto { font-size: 14px; font-weight: bold; }
        .emitido { font-size: 10px; color: #475569; }
        .meta-grid { display: flex; flex-wrap: wrap; gap: 18px; font-size: 11px; background: #f1f5f9; padding: 5px 8px; border: 1px solid #cbd5e1; border-radius: 4px; }
        table { width: 100%; border-collapse: collapse; font-size: 9px; }
        th, td { border: 1px solid #94a3b8; padding: 3px 4px; text-align: left; }
        th { background: #e2e8f0; }
        .num { text-align: center; }
      </style>
    </head>
    <body>
      ${pagesHtml}
      <script>window.onload = function() { window.print(); };<\/script>
    </body>
    </html>
  `);
  win.document.close();
}

/* =========================================================================
 * UTILIDADES DE ESCAPE
 * ========================================================================= */

function escapeHtml(str) {
  return String(str === undefined || str === null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;');
}
