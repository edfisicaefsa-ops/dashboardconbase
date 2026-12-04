import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  createUserWithEmailAndPassword,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  query,
  where,
  writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAs_uwq9ubXXTUB2QMtBMYgTrQgDGOGUUg",
  authDomain: "dashboard-5e8c0.firebaseapp.com",
  projectId: "dashboard-5e8c0",
  storageBucket: "dashboard-5e8c0.firebasestorage.app",
  messagingSenderId: "1080282551185",
  appId: "1:1080282551185:web:49450ce9c70f10c5ab8030"
};

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

const COLS = {
  users: 'usuarios',
  classrooms: 'aulas',
  subjects: 'materias',
  assignments: 'asignaciones',
  coordinators: 'coordinadores',
  students: 'alumnos',
  grades: 'calificaciones',
  attendance: 'presentismo',
  config: 'configuracion',
  chapero: 'chapero'
};

const DEFAULT_CONFIG = {
  Nombre_Instituto: 'Escuela de Suboficiales',
  Ciclo_Lectivo: String(new Date().getFullYear()),
  Nota_Minima_Aprobacion: '6',
  Parcial_Minimo_Promocion: '4',
  Plataforma_Cerrada: 'NO',
  Horas_Por_Dia: '6',
  Mensaje_Recuperacion: 'Si desea recuperar su contraseña comunicarse con la Div. Estudios.',
  Escudo: ''
};

/* =========================================================================
 * AUTENTICACIÓN Y SEGUNDA INSTANCIA PARA CREAR USUARIOS SIN DESLOGUEAR
 * ========================================================================= */

async function resolveUserProfileAfterAuth(firebaseUser) {
  const email = String((firebaseUser && firebaseUser.email) || '').trim().toLowerCase();
  if (!email) {
    await signOut(auth);
    throw new Error('La cuenta no tiene un correo electrónico válido.');
  }

  const snap = await getDoc(doc(db, COLS.users, email));
  if (!snap.exists()) {
    await signOut(auth);
    throw new Error(`El correo ${email} no está habilitado en el sistema. Comunicate con administración.`);
  }

  const u = snap.data();
  if (String(u.Activo || 'SI').toUpperCase() === 'NO') {
    await signOut(auth);
    throw new Error('Tu usuario se encuentra inactivo.');
  }

  const rol = String(u.Rol || 'profesor').trim().toLowerCase();
  let assignedClassroom = null;
  if (rol === 'bedel') {
    const aulas = await readAllDocs(COLS.classrooms);
    assignedClassroom = aulas.find(c =>
      String(c.LP_Bedel || '').trim() === String(u.LP || '').trim() ||
      String(c.LP_Subbedel || '').trim() === String(u.LP || '').trim()
    ) || null;
    if (!assignedClassroom) {
      await signOut(auth);
      throw new Error('Este usuario tiene rol bedel pero aún no fue asignado como Bedel o Sub-bedel en ningún aula.');
    }
  }

  const cfg = await getConfigMap();
  return {
    config: cfg,
    user: {
      LP: String(u.LP || '').trim(),
      Usuario: String(u.Usuario || email).trim(),
      Email: email,
      Apellido: String(u.Apellido || '').trim(),
      Nombre: String(u.Nombre || '').trim(),
      Rol: rol,
      Telefono: String(u.Telefono || '').trim(),
      ID_Aula: assignedClassroom ? String(assignedClassroom.ID_Aula).trim() : '',
      Nombre_Aula: assignedClassroom ? String(assignedClassroom.Nombre_Aula).trim() : ''
    }
  };
}

export async function fbLoginWithEmail(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password) {
    throw new Error('Ingresá correo y contraseña.');
  }
  const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
  return await resolveUserProfileAfterAuth(cred.user);
}

export async function fbLoginWithGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return await resolveUserProfileAfterAuth(cred.user);
}

export async function fbLogout() {
  await signOut(auth);
}

export async function fbSendPasswordReset(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('Ingresá un correo electrónico válido.');
  await sendPasswordResetEmail(auth, cleanEmail);
  return { ok: true };
}

async function createAuthUserWithoutLogout(email, password) {
  const appName = 'AdminWorker_' + Date.now();
  const secondaryApp = initializeApp(firebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);
  try {
    await createUserWithEmailAndPassword(secondaryAuth, email, password);
  } finally {
    try { await signOut(secondaryAuth); } catch (_) {}
    try { await deleteApp(secondaryApp); } catch (_) {}
  }
}

/* =========================================================================
 * HELPERS DE FIRESTORE Y CÁLCULOS
 * ========================================================================= */

async function readAllDocs(colName) {
  const snap = await getDocs(collection(db, colName));
  return snap.docs.map(d => Object.assign({ _id: d.id }, d.data()));
}

async function deleteCollectionDocs(colName) {
  const snap = await getDocs(collection(db, colName));
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 400) {
    const batch = writeBatch(db);
    docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
}

function round3(val) {
  return Math.round((Number(val) + Number.EPSILON) * 1000) / 1000;
}

function parseGradeNumber(rawVal) {
  if (rawVal === '' || rawVal === null || rawVal === undefined) return null;
  const normalized = String(rawVal).trim().replace(',', '.');
  if (normalized === '') return null;
  const num = Number(normalized);
  if (isNaN(num) || num < 1 || num > 10) return null;
  return round3(num);
}

function normalizeGradeInput(rawVal, fieldLabel) {
  if (rawVal === '' || rawVal === null || rawVal === undefined) return '';
  const s = String(rawVal).trim().replace(',', '.');
  if (s === '') return '';
  const n = Number(s);
  if (isNaN(n) || n < 1 || n > 10) {
    throw new Error(`La calificación "${fieldLabel}" (${rawVal}) debe ser un número entre 1 y 10.`);
  }
  return round3(n);
}

function avgNums(nums) {
  const valid = (nums || []).filter(n => n !== null && n !== undefined && !isNaN(Number(n)));
  if (valid.length === 0) return '';
  return round3(valid.reduce((a, b) => a + Number(b), 0) / valid.length);
}

function getTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function calcGradeSummary(g, mat, cfg) {
  const minAprob = Number(cfg.Nota_Minima_Aprobacion || 6);
  const minParcial = Number(cfg.Parcial_Minimo_Promocion || 4);

  const n1p1 = parseGradeNumber(g.P1_N1);
  const n2p1 = parseGradeNumber(g.P1_N2);
  const recP1 = parseGradeNumber(g.P1_Rec);
  const n1p2 = parseGradeNumber(g.P2_N1);
  const n2p2 = parseGradeNumber(g.P2_N2);
  const recP2 = parseGradeNumber(g.P2_Rec);
  const finalVal = parseGradeNumber(g.FINAL);
  const recFinalVal = parseGradeNumber(g.REC_FINAL);

  const p1Inputs = recP1 !== null ? [n1p1, n2p1, recP1].filter(v => v !== null) : [n1p1, n2p1].filter(v => v !== null);
  const promP1 = avgNums(p1Inputs);
  const p2Inputs = recP2 !== null ? [n1p2, n2p2, recP2].filter(v => v !== null) : [n1p2, n2p2].filter(v => v !== null);
  const promP2 = avgNums(p2Inputs);

  let promedioParcial = '';
  if (promP1 !== '' && promP2 !== '') promedioParcial = round3((Number(promP1) + Number(promP2)) / 2);
  else if (promP1 !== '') promedioParcial = round3(promP1);
  else if (promP2 !== '') promedioParcial = round3(promP2);

  const esPromocional = String((mat && mat.Promocional) || 'SI').trim().toUpperCase() === 'SI';
  const hasParcialAplazo =
    (n1p1 !== null && n1p1 < minParcial) ||
    (n2p1 !== null && n2p1 < minParcial) ||
    (n1p2 !== null && n1p2 < minParcial) ||
    (n2p2 !== null && n2p2 < minParcial) ||
    (promP1 !== '' && Number(promP1) < minParcial) ||
    (promP2 !== '' && Number(promP2) < minParcial);

  const completosPeriodos = promP1 !== '' && promP2 !== '';
  const promociono = esPromocional && completosPeriodos && !hasParcialAplazo && Number(promedioParcial) >= minAprob;

  const finalDesaprobado = finalVal !== null && finalVal < minAprob;
  const finalAprobado = finalVal !== null && finalVal >= minAprob;
  const recFinalDesaprobado = recFinalVal !== null && recFinalVal < minAprob;
  const recFinalAprobado = recFinalVal !== null && recFinalVal >= minAprob;

  let promedioGeneral = '';
  let promedioFinal = '';
  let requiereFinal = false;
  let motivoFinal = '';
  let condicion = 'Cursando';

  if (promociono) {
    condicion = 'Promocional';
    promedioGeneral = promedioParcial;
    promedioFinal = promedioParcial;
  } else {
    if (finalVal !== null && promedioParcial !== '') promedioGeneral = round3((Number(promedioParcial) + finalVal) / 2);
    else if (finalVal !== null) promedioGeneral = round3(finalVal);

    if (recFinalVal !== null) {
      const base = promedioGeneral !== '' ? Number(promedioGeneral) : (promedioParcial !== '' ? Number(promedioParcial) : null);
      promedioFinal = base !== null ? round3((base + recFinalVal) / 2) : round3(recFinalVal);
    } else if (promedioGeneral !== '') promedioFinal = promedioGeneral;
    else if (promedioParcial !== '') promedioFinal = promedioParcial;

    if (finalAprobado) {
      condicion = 'Aprobado (Final)';
      requiereFinal = false;
    } else if (recFinalAprobado) {
      condicion = 'Aprobado (Rec. Final)';
      requiereFinal = false;
    } else if (finalDesaprobado) {
      requiereFinal = true;
      condicion = recFinalDesaprobado ? 'Desaprobado (Rec. Final)' : 'A Rec. Final';
      motivoFinal = recFinalDesaprobado ? 'Desaprobó examen final y recuperatorio de final' : 'Desaprobó examen final (rinde recuperatorio)';
    } else if (completosPeriodos) {
      requiereFinal = true;
      condicion = 'A final';
      motivoFinal = !esPromocional ? 'Materia no promocional (rinde final)' : 'No alcanzó condiciones de promoción (rinde final)';
    }
  }

  return {
    promP1, promP2, promedioParcial, promedioGeneral, promedioFinal,
    promFinal: promedioFinal, promociono, condicion, requiereFinal,
    motivoFinal, finalDesaprobado, recFinalDesaprobado
  };
}

/* =========================================================================
 * CONFIGURACIÓN Y BRANDING
 * ========================================================================= */

async function getConfigMap() {
  const snap = await getDoc(doc(db, COLS.config, 'global'));
  if (!snap.exists()) return Object.assign({}, DEFAULT_CONFIG);
  return Object.assign({}, DEFAULT_CONFIG, snap.data());
}

/* =========================================================================
 * ENRUTADOR PRINCIPAL (EQUIVALENTE A apiPost)
 * ========================================================================= */

export async function fbCall(action, payload = {}, sessionUser = null) {
  switch (action) {
    case 'getPublicBranding': {
      const cfg = await getConfigMap();
      return {
        Nombre_Instituto: String(cfg.Nombre_Instituto || DEFAULT_CONFIG.Nombre_Instituto).trim(),
        Escudo: String(cfg.Escudo || '').trim(),
        Mensaje_Recuperacion: String(cfg.Mensaje_Recuperacion || DEFAULT_CONFIG.Mensaje_Recuperacion).trim()
      };
    }

    case 'changeOwnPassword': {
      const user = auth.currentUser;
      if (!user || !user.email) throw new Error('Sesión no identificada.');
      const cur = String(payload.currentPassword || '');
      const next = String(payload.newPassword || '');
      if (next.length < 6) throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
      const cred = EmailAuthProvider.credential(user.email, cur);
      await reauthenticateWithCredential(user, cred);
      await updatePassword(user, next);
      return { ok: true };
    }

    case 'getBootstrap': {
      const rol = String((sessionUser && sessionUser.Rol) || '').toLowerCase();
      const lp = String((sessionUser && sessionUser.LP) || '').trim();
      const [cfg, classrooms, subjects, allAssignments, students] = await Promise.all([
        getConfigMap(),
        fbCall('listClassrooms', {}, sessionUser),
        readAllDocs(COLS.subjects),
        fbCall('listAssignments', {}, sessionUser),
        rol === 'admin' ? fbCall('listStudents', {}, sessionUser) : Promise.resolve([])
      ]);
      const assignments = rol === 'profesor' ? allAssignments.filter(a => a.LP_Profesor === lp) : allAssignments;
      return { config: cfg, classrooms, subjects, students, assignments };
    }

    case 'listUsers': {
      const users = await readAllDocs(COLS.users);
      return users.map(u => ({
        LP: String(u.LP || '').trim(),
        Usuario: String(u.Usuario || u.Email || '').trim(),
        Email: String(u.Email || u._id || '').trim().toLowerCase(),
        Apellido: String(u.Apellido || '').trim(),
        Nombre: String(u.Nombre || '').trim(),
        Rol: String(u.Rol || 'profesor').trim().toLowerCase(),
        Telefono: String(u.Telefono || '').trim(),
        Activo: String(u.Activo || 'SI').trim().toUpperCase(),
        Password: ''
      }));
    }

    case 'saveUser': {
      const u = payload.user || {};
      const lp = String(u.LP || '').trim();
      const email = String(u.Email || '').trim().toLowerCase();
      const password = String(u.Password || '').trim();
      const apellido = String(u.Apellido || '').trim();
      const nombre = String(u.Nombre || '').trim();
      const usuario = String(u.Usuario || email).trim();
      const rol = String(u.Rol || 'profesor').trim().toLowerCase();
      const telefono = String(u.Telefono || '').trim();
      const activo = String(u.Activo || 'SI').trim().toUpperCase();
      const isEdit = Boolean(payload.originalLp);

      if (!lp || !email || !apellido || !nombre) {
        throw new Error('Completá LP, Correo electrónico, Apellido y Nombre.');
      }

      const existingUsers = await readAllDocs(COLS.users);
      const originalLp = String(payload.originalLp || '').trim();
      if (!isEdit) {
        if (existingUsers.some(x => String(x.LP || '').trim() === lp)) {
          throw new Error('Ya existe un usuario con el LP ' + lp);
        }
        if (existingUsers.some(x => String(x.Email || x._id || '').toLowerCase() === email)) {
          throw new Error('Ya existe un usuario con el correo ' + email);
        }
        if (password && password.length < 6) {
          throw new Error('La contraseña inicial debe tener al menos 6 caracteres (o dejala vacía si entra con Google).');
        }
        if (password) {
          await createAuthUserWithoutLogout(email, password);
        }
      } else {
        if (lp !== originalLp && existingUsers.some(x => String(x.LP || '').trim() === lp)) {
          throw new Error('Ya existe otro usuario con el LP ' + lp);
        }
        const prevDoc = existingUsers.find(x => String(x.LP || '').trim() === originalLp);
        if (prevDoc && prevDoc._id !== email) {
          await deleteDoc(doc(db, COLS.users, prevDoc._id));
        }
      }

      await setDoc(doc(db, COLS.users, email), {
        LP: lp,
        Usuario: usuario,
        Email: email,
        Apellido: apellido,
        Nombre: nombre,
        Rol: rol,
        Telefono: telefono,
        Activo: activo
      });
      return { ok: true };
    }

    case 'deleteUser': {
      const lp = String(payload.LP || '').trim();
      const users = await readAllDocs(COLS.users);
      const target = users.find(u => String(u.LP || '').trim() === lp);
      if (!target) throw new Error('Usuario no encontrado.');
      await deleteDoc(doc(db, COLS.users, target._id));
      return { ok: true };
    }

    case 'listClassrooms': {
      const [classrooms, users] = await Promise.all([
        readAllDocs(COLS.classrooms),
        readAllDocs(COLS.users)
      ]);
      const userMap = {};
      users.forEach(u => { userMap[String(u.LP || '').trim()] = u; });

      return classrooms.map(c => {
        const lpB = String(c.LP_Bedel || '').trim();
        const lpS = String(c.LP_Subbedel || '').trim();
        const bU = userMap[lpB];
        const sU = userMap[lpS];
        return {
          ID_Aula: String(c.ID_Aula || c._id).trim(),
          Nombre_Aula: String(c.Nombre_Aula || '').trim(),
          Especialidad: String(c.Especialidad || '').trim(),
          Activa: String(c.Activa || 'SI').trim().toUpperCase(),
          LP_Bedel: lpB,
          Nombre_Bedel: bU ? `${bU.Apellido}, ${bU.Nombre}` : '',
          LP_Subbedel: lpS,
          Nombre_Subbedel: sU ? `${sU.Apellido}, ${sU.Nombre}` : ''
        };
      });
    }

    case 'saveClassroom': {
      const c = payload.classroom || {};
      const nombre = String(c.Nombre_Aula || '').trim();
      const esp = String(c.Especialidad || '').trim();
      const activa = String(c.Activa || 'SI').trim().toUpperCase();
      if (!nombre || !esp) throw new Error('Complete Nombre_Aula y Especialidad.');

      const originalId = String(payload.originalId || '').trim();
      const idAula = originalId || String(c.ID_Aula || '').trim() || ('AULA_' + nombre.replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase() + '_' + String(Date.now()).slice(-4));
      let lpBedel = String(c.LP_Bedel || '').trim();
      let lpSubbedel = String(c.LP_Subbedel || '').trim();
      if (originalId) {
        const prev = await getDoc(doc(db, COLS.classrooms, originalId));
        if (prev.exists()) {
          lpBedel = String(prev.data().LP_Bedel || '').trim();
          lpSubbedel = String(prev.data().LP_Subbedel || '').trim();
        }
      }
      await setDoc(doc(db, COLS.classrooms, idAula), {
        ID_Aula: idAula,
        Nombre_Aula: nombre,
        Especialidad: esp,
        Activa: activa,
        LP_Bedel: lpBedel,
        LP_Subbedel: lpSubbedel
      });
      return { ID_Aula: idAula };
    }

    case 'deleteClassroom': {
      await deleteDoc(doc(db, COLS.classrooms, String(payload.ID_Aula || '').trim()));
      return { ok: true };
    }

    case 'assignClassroomBedel': {
      const idAula = String(payload.ID_Aula || '').trim();
      const slot = String(payload.slot || 'bedel').trim().toLowerCase();
      const lpBedel = String(payload.LP_Bedel || '').trim();
      const aulas = await readAllDocs(COLS.classrooms);
      const batch = writeBatch(db);

      if (lpBedel) {
        aulas.forEach(a => {
          const patch = {};
          if (String(a.LP_Bedel || '').trim() === lpBedel) patch.LP_Bedel = '';
          if (String(a.LP_Subbedel || '').trim() === lpBedel) patch.LP_Subbedel = '';
          if (Object.keys(patch).length > 0) {
            batch.set(doc(db, COLS.classrooms, a._id), patch, { merge: true });
          }
        });
      }
      const field = slot === 'subbedel' ? 'LP_Subbedel' : 'LP_Bedel';
      batch.set(doc(db, COLS.classrooms, idAula), { [field]: lpBedel }, { merge: true });
      await batch.commit();
      return { ok: true };
    }

    case 'listSubjects': {
      return await readAllDocs(COLS.subjects);
    }

    case 'saveSubject': {
      const m = payload.subject || {};
      const nombre = String(m.Nombre_Materia || '').trim();
      if (!nombre) throw new Error('Ingrese Nombre_Materia.');
      const originalId = String(payload.originalId || '').trim();
      const idMat = originalId || ('MAT_' + nombre.replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase() + '_' + String(Date.now()).slice(-4));
      await setDoc(doc(db, COLS.subjects, idMat), {
        ID_Materia: idMat,
        Nombre_Materia: nombre,
        Regimen: String(m.Regimen || 'Anual').trim(),
        Promocional: String(m.Promocional || 'SI').trim().toUpperCase(),
        Seguridad: String(m.Seguridad || 'SI').trim().toUpperCase(),
        Bomberos: String(m.Bomberos || 'SI').trim().toUpperCase(),
        Comunicaciones: String(m.Comunicaciones || 'SI').trim().toUpperCase(),
        Activa: String(m.Activa || 'SI').trim().toUpperCase()
      });
      return { ID_Materia: idMat };
    }

    case 'deleteSubject': {
      await deleteDoc(doc(db, COLS.subjects, String(payload.ID_Materia || '').trim()));
      return { ok: true };
    }

    case 'listAssignments': {
      const [assignments, classrooms, subjects, users, chaperoSlots] = await Promise.all([
        readAllDocs(COLS.assignments),
        readAllDocs(COLS.classrooms),
        readAllDocs(COLS.subjects),
        readAllDocs(COLS.users),
        readAllDocs(COLS.chapero)
      ]);

      const dayOrder = { Lunes: 1, Martes: 2, 'Miércoles': 3, Miercoles: 3, Jueves: 4, Viernes: 5 };
      const chaperoByKey = {};
      chaperoSlots.forEach(s => {
        const k = `${s.ID_Aula}::${s.ID_Materia}`;
        if (!chaperoByKey[k]) chaperoByKey[k] = [];
        chaperoByKey[k].push({ dia: s.Dia, hora: Number(s.Hora) });
      });
      const chaperoMap = {};
      Object.keys(chaperoByKey).forEach(k => {
        chaperoMap[k] = chaperoByKey[k]
          .sort((a, b) => (dayOrder[a.dia] || 99) - (dayOrder[b.dia] || 99) || a.hora - b.hora)
          .map(x => `${x.dia} ${x.hora}ªh`)
          .join(', ');
      });

      const aulaMap = {}; classrooms.forEach(c => { aulaMap[c.ID_Aula] = c; });
      const matMap = {}; subjects.forEach(m => { matMap[m.ID_Materia] = m; });
      const userMap = {}; users.forEach(u => { userMap[u.LP] = u; });

      return assignments.map(a => {
        const au = aulaMap[a.ID_Aula];
        const mat = matMap[a.ID_Materia];
        const prof = userMap[a.LP_Profesor];
        return {
          ID_Asignacion: String(a.ID_Asignacion || a._id).trim(),
          ID_Aula: a.ID_Aula,
          Nombre_Aula: au ? au.Nombre_Aula : a.ID_Aula,
          Especialidad: au ? au.Especialidad : '',
          ID_Materia: a.ID_Materia,
          Nombre_Materia: mat ? mat.Nombre_Materia : a.ID_Materia,
          Regimen: mat ? mat.Regimen : '',
          LP_Profesor: a.LP_Profesor,
          Nombre_Profesor: prof ? `${prof.Apellido}, ${prof.Nombre}` : a.LP_Profesor,
          Horarios_Chapero: chaperoMap[`${a.ID_Aula}::${a.ID_Materia}`] || '-'
        };
      });
    }

    case 'saveAssignment': {
      const a = payload.assignment || {};
      const idAula = String(a.ID_Aula || '').trim();
      const idMat = String(a.ID_Materia || '').trim();
      const lpProf = String(a.LP_Profesor || '').trim();
      if (!idAula || !idMat || !lpProf) throw new Error('Seleccione Aula, Materia y Profesor.');

      const assignments = await readAllDocs(COLS.assignments);
      const dup = assignments.find(x => x.ID_Aula === idAula && x.ID_Materia === idMat && x.LP_Profesor !== lpProf);
      if (dup && !payload.replaceExisting) {
        throw new Error('Confirme reemplazo: ya existe un profesor asignado a esa Aula y Materia.');
      }
      const idAsg = dup ? dup._id : ('ASG_' + Date.now());
      await setDoc(doc(db, COLS.assignments, idAsg), {
        ID_Asignacion: idAsg,
        ID_Aula: idAula,
        ID_Materia: idMat,
        LP_Profesor: lpProf
      });
      return { ID_Asignacion: idAsg };
    }

    case 'deleteAssignment': {
      await deleteDoc(doc(db, COLS.assignments, String(payload.ID_Asignacion || '').trim()));
      return { ok: true };
    }

    case 'listCoordinators': {
      const [rows, subjects, users, assignments] = await Promise.all([
        readAllDocs(COLS.coordinators),
        readAllDocs(COLS.subjects),
        readAllDocs(COLS.users),
        fbCall('listAssignments', {}, sessionUser)
      ]);
      const matMap = {}; subjects.forEach(m => { matMap[m.ID_Materia] = m; });
      const userMap = {}; users.forEach(u => { userMap[u.LP] = u; });

      return rows.map(r => {
        const mat = matMap[r.ID_Materia];
        const u = userMap[r.LP_Coordinador];
        return {
          ID_Materia: r.ID_Materia,
          Nombre_Materia: mat ? mat.Nombre_Materia : r.ID_Materia,
          LP_Coordinador: r.LP_Coordinador,
          Apellido: u ? u.Apellido : '',
          Nombre: u ? u.Nombre : r.LP_Coordinador,
          Nombre_Coordinador: u ? `${u.Apellido}, ${u.Nombre}` : r.LP_Coordinador,
          Telefono: u ? (u.Telefono || '-') : '-',
          Email: u ? (u.Email || '-') : '-',
          designaciones: assignments.filter(a => a.ID_Materia === r.ID_Materia)
        };
      });
    }

    case 'saveCoordinator': {
      const c = payload.coordinator || payload;
      const idMat = String(c.ID_Materia || '').trim();
      const lpCoord = String(c.LP_Coordinador || '').trim();
      if (!idMat || !lpCoord) throw new Error('Seleccione un profesor y una materia.');
      await setDoc(doc(db, COLS.coordinators, idMat), { ID_Materia: idMat, LP_Coordinador: lpCoord });
      return { ok: true };
    }

    case 'deleteCoordinator': {
      await deleteDoc(doc(db, COLS.coordinators, String(payload.ID_Materia || '').trim()));
      return { ok: true };
    }

    case 'listStudents': {
      const [students, classrooms] = await Promise.all([
        readAllDocs(COLS.students),
        readAllDocs(COLS.classrooms)
      ]);
      const aulaMap = {}; classrooms.forEach(c => { aulaMap[c.ID_Aula] = c; });
      return students.map(s => {
        const au = aulaMap[s.ID_Aula];
        return {
          LP: String(s.LP || s._id).trim(),
          Apellido: String(s.Apellido || '').trim(),
          Nombre: String(s.Nombre || '').trim(),
          ID_Aula: String(s.ID_Aula || '').trim(),
          Nombre_Aula: au ? au.Nombre_Aula : '',
          Especialidad: String(s.Especialidad || (au ? au.Especialidad : '') || '').trim(),
          Genero: String(s.Genero || '').trim(),
          Estado: String(s.Estado || 'Alta').trim()
        };
      });
    }

    case 'saveStudent': {
      const s = payload.student || {};
      const lp = String(s.LP || '').trim();
      const apellido = String(s.Apellido || '').trim();
      const nombre = String(s.Nombre || '').trim();
      if (!lp || !apellido || !nombre) throw new Error('Complete LP, Apellido y Nombre.');

      const classrooms = await readAllDocs(COLS.classrooms);
      const rawAula = String(s.ID_Aula || '').trim();
      const matched = classrooms.find(c => c.ID_Aula === rawAula || String(c.Nombre_Aula || '').toLowerCase() === rawAula.toLowerCase());
      const finalAulaId = matched ? matched.ID_Aula : '';
      const finalEsp = matched ? (matched.Especialidad || s.Especialidad || '') : (s.Especialidad || '');

      const originalLp = String(payload.originalLp || lp).trim();
      const existing = await readAllDocs(COLS.students);
      if (originalLp && lp !== originalLp && existing.some(x => x.LP === lp)) {
        throw new Error('Ya existe otro aspirante con el LP ' + lp);
      }
      if (!originalLp && existing.some(x => x.LP === lp)) {
        throw new Error('Ya existe un aspirante con el LP ' + lp);
      }
      if (originalLp && originalLp !== lp) {
        await deleteDoc(doc(db, COLS.students, originalLp));
      }

      await setDoc(doc(db, COLS.students, lp), {
        LP: lp,
        Apellido: apellido,
        Nombre: nombre,
        ID_Aula: finalAulaId,
        Especialidad: finalEsp,
        Genero: String(s.Genero || '').trim(),
        Estado: String(s.Estado || 'Alta').trim() || 'Alta'
      });
      return { LP: lp };
    }

    case 'bulkSaveStudents': {
      const list = Array.isArray(payload.students) ? payload.students : [];
      const classrooms = await readAllDocs(COLS.classrooms);
      const existing = await readAllDocs(COLS.students);
      const existingSet = new Set(existing.map(x => x.LP));
      let created = 0, updated = 0;

      for (let i = 0; i < list.length; i += 400) {
        const batch = writeBatch(db);
        list.slice(i, i + 400).forEach(r => {
          const lp = String(r.LP || '').trim();
          if (!lp) return;
          const rawAula = String(r.ID_Aula || '').trim();
          const matched = classrooms.find(c => c.ID_Aula === rawAula || String(c.Nombre_Aula || '').toLowerCase() === rawAula.toLowerCase());
          batch.set(doc(db, COLS.students, lp), {
            LP: lp,
            Apellido: String(r.Apellido || '').trim(),
            Nombre: String(r.Nombre || '').trim(),
            ID_Aula: matched ? matched.ID_Aula : '',
            Especialidad: matched ? (matched.Especialidad || '') : '',
            Genero: String(r.Genero || '').trim(),
            Estado: String(r.Estado || 'Alta').trim() || 'Alta'
          });
          if (existingSet.has(lp)) updated++;
          else { created++; existingSet.add(lp); }
        });
        await batch.commit();
      }
      return { created, updated };
    }

    case 'deleteStudent': {
      await deleteDoc(doc(db, COLS.students, String(payload.LP || '').trim()));
      return { ok: true };
    }

    case 'getStudentAcademicDetail': {
      const lp = String(payload.LP || '').trim();
      const [cfg, stSnap, classrooms, subjects, assignments, users, gradesSnap] = await Promise.all([
        getConfigMap(),
        getDoc(doc(db, COLS.students, lp)),
        readAllDocs(COLS.classrooms),
        readAllDocs(COLS.subjects),
        readAllDocs(COLS.assignments),
        readAllDocs(COLS.users),
        getDocs(query(collection(db, COLS.grades), where('LP_Alumno', '==', lp)))
      ]);
      if (!stSnap.exists()) throw new Error('Aspirante no encontrado.');
      const st = stSnap.data();
      const aula = classrooms.find(c => c.ID_Aula === st.ID_Aula);
      const gradeByMat = {};
      gradesSnap.docs.forEach(d => { const g = d.data(); gradeByMat[g.ID_Materia] = g; });
      const userMap = {}; users.forEach(u => { userMap[u.LP] = u; });
      const profByAulaMat = {};
      assignments.forEach(a => {
        const p = userMap[a.LP_Profesor];
        if (p) profByAulaMat[`${a.ID_Aula}::${a.ID_Materia}`] = `${p.Apellido}, ${p.Nombre}`;
      });

      const esp = String(st.Especialidad || (aula ? aula.Especialidad : '') || '').trim();
      const applicableSubjects = subjects.filter(m => !esp || String(m[esp] || 'SI').toUpperCase() === 'SI');
      const pendingFinals = [];
      let allApproved = applicableSubjects.length > 0;

      const subjectRows = applicableSubjects.map(m => {
        const g = gradeByMat[m.ID_Materia] || {};
        const calc = calcGradeSummary(g, m, cfg);
        const profName = profByAulaMat[`${st.ID_Aula}::${m.ID_Materia}`] || 'Sin asignar';
        if (calc.requiereFinal) {
          pendingFinals.push({ Nombre_Materia: m.Nombre_Materia, Regimen: m.Regimen, Profesor: profName, motivoFinal: calc.motivoFinal });
        }
        if (calc.promedioFinal === '' || calc.condicion === 'Cursando' || calc.requiereFinal || calc.recFinalDesaprobado) {
          allApproved = false;
        }
        return {
          Nombre_Materia: m.Nombre_Materia,
          Profesor: profName,
          P1_N1: g.P1_N1 ?? '', P1_N2: g.P1_N2 ?? '', P1_Rec: g.P1_Rec ?? '', Prom_P1: calc.promP1,
          P2_N1: g.P2_N1 ?? '', P2_N2: g.P2_N2 ?? '', P2_Rec: g.P2_Rec ?? '', Prom_P2: calc.promP2,
          Promedio_Parcial: calc.promedioParcial, FINAL: g.FINAL ?? '', Promedio_General: calc.promedioGeneral,
          REC_FINAL: g.REC_FINAL ?? '', Promedio_Final: calc.promedioFinal, Prom_Final: calc.promedioFinal,
          estado: calc.condicion, requiereFinal: calc.requiereFinal
        };
      });

      return {
        student: {
          LP: st.LP, Apellido: st.Apellido, Nombre: st.Nombre,
          ID_Aula: st.ID_Aula, Nombre_Aula: aula ? aula.Nombre_Aula : st.ID_Aula,
          Especialidad: esp, Estado: st.Estado || 'Alta'
        },
        subjects: subjectRows,
        pendingFinals,
        hasPendingFinals: pendingFinals.length > 0,
        allApproved
      };
    }

    case 'getGradesForAssignment': {
      const idAula = String(payload.ID_Aula || '').trim();
      const idMat = String(payload.ID_Materia || '').trim();
      const [cfg, aulaSnap, matSnap, asgSnap, stSnap, grSnap, users] = await Promise.all([
        getConfigMap(),
        getDoc(doc(db, COLS.classrooms, idAula)),
        getDoc(doc(db, COLS.subjects, idMat)),
        getDocs(query(collection(db, COLS.assignments), where('ID_Aula', '==', idAula), where('ID_Materia', '==', idMat))),
        getDocs(query(collection(db, COLS.students), where('ID_Aula', '==', idAula))),
        getDocs(query(collection(db, COLS.grades), where('ID_Aula', '==', idAula), where('ID_Materia', '==', idMat))),
        readAllDocs(COLS.users)
      ]);
      const aula = aulaSnap.exists() ? aulaSnap.data() : {};
      const mat = matSnap.exists() ? matSnap.data() : {};
      const asg = asgSnap.docs[0] ? asgSnap.docs[0].data() : null;
      const prof = asg ? users.find(u => u.LP === asg.LP_Profesor) : null;
      const gradeByLp = {};
      grSnap.docs.forEach(d => { const g = d.data(); gradeByLp[g.LP_Alumno] = g; });

      const rows = stSnap.docs.map(d => {
        const s = d.data();
        const g = gradeByLp[s.LP] || {};
        const calc = calcGradeSummary(g, mat, cfg);
        return {
          LP_Alumno: s.LP, Apellido: s.Apellido, Nombre: s.Nombre, Estado: s.Estado || 'Alta',
          P1_N1: g.P1_N1 ?? '', P1_N2: g.P1_N2 ?? '', P1_Rec: g.P1_Rec ?? '', Prom_P1: calc.promP1,
          P2_N1: g.P2_N1 ?? '', P2_N2: g.P2_N2 ?? '', P2_Rec: g.P2_Rec ?? '', Prom_P2: calc.promP2,
          Promedio_Parcial: calc.promedioParcial, FINAL: g.FINAL ?? '', Promedio_General: calc.promedioGeneral,
          REC_FINAL: g.REC_FINAL ?? '', Promedio_Final: calc.promedioFinal, Prom_Final: calc.promedioFinal,
          Condicion: calc.condicion, Promociono: calc.promociono, Final_Desaprobado: calc.finalDesaprobado
        };
      });

      return {
        meta: {
          instituto: cfg.Nombre_Instituto || DEFAULT_CONFIG.Nombre_Instituto,
          cicloLectivo: cfg.Ciclo_Lectivo || DEFAULT_CONFIG.Ciclo_Lectivo,
          Nombre_Aula: aula.Nombre_Aula || idAula,
          Especialidad: aula.Especialidad || '',
          Nombre_Materia: mat.Nombre_Materia || idMat,
          Promocional: String(mat.Promocional || 'SI').toUpperCase(),
          Profesor: prof ? `${prof.Apellido}, ${prof.Nombre}` : 'Sin asignar'
        },
        rows
      };
    }

    case 'saveGradesBatch': {
      const cfg = await getConfigMap();
      const isAdmin = String((sessionUser && sessionUser.Rol) || '').toLowerCase() === 'admin';
      if (!isAdmin && String(cfg.Plataforma_Cerrada || 'NO').toUpperCase() === 'SI') {
        throw new Error('La plataforma se encuentra cerrada para la carga de calificaciones.');
      }

      const idMat = String(payload.ID_Materia || '').trim();
      const items = Array.isArray(payload.items) ? payload.items : [];
      for (let i = 0; i < items.length; i += 400) {
        const batch = writeBatch(db);
        items.slice(i, i + 400).forEach(r => {
          const lp = String(r.LP_Alumno || '').trim();
          const idAula = String(r.ID_Aula || '').trim();
          if (!lp || !idAula) return;
          const docId = `${idAula}__${idMat}__${lp}`;
          const data = {
            ID_Aula: idAula,
            ID_Materia: idMat,
            LP_Alumno: lp,
            P1_N1: normalizeGradeInput(r.P1_N1, 'P1 N1'),
            P1_N2: normalizeGradeInput(r.P1_N2, 'P1 N2'),
            P1_Rec: normalizeGradeInput(r.P1_Rec, 'P1 Rec'),
            P2_N1: normalizeGradeInput(r.P2_N1, 'P2 N1'),
            P2_N2: normalizeGradeInput(r.P2_N2, 'P2 N2'),
            P2_Rec: normalizeGradeInput(r.P2_Rec, 'P2 Rec')
          };
          if (isAdmin) {
            if (r.FINAL !== undefined) data.FINAL = normalizeGradeInput(r.FINAL, 'FINAL');
            if (r.REC_FINAL !== undefined) data.REC_FINAL = normalizeGradeInput(r.REC_FINAL, 'REC_FINAL');
          }
          batch.set(doc(db, COLS.grades, docId), data, { merge: true });
        });
        await batch.commit();
      }
      return { ok: true, count: items.length };
    }

    case 'getReports': {
      const [cfg, students, classrooms, subjects, grades, assignments, users] = await Promise.all([
        getConfigMap(),
        readAllDocs(COLS.students),
        readAllDocs(COLS.classrooms),
        readAllDocs(COLS.subjects),
        readAllDocs(COLS.grades),
        readAllDocs(COLS.assignments),
        readAllDocs(COLS.users)
      ]);
      const minAprob = Number(cfg.Nota_Minima_Aprobacion || 6);
      const minParcial = Number(cfg.Parcial_Minimo_Promocion || 4);

      const aulaMap = {}; classrooms.forEach(c => { aulaMap[c.ID_Aula] = c; });
      const matMap = {}; subjects.forEach(m => { matMap[m.ID_Materia] = m; });
      const userMap = {}; users.forEach(u => { userMap[u.LP] = u; });
      const profByAulaMat = {};
      const assignmentsByAula = {};
      assignments.forEach(a => {
        if (!assignmentsByAula[a.ID_Aula]) assignmentsByAula[a.ID_Aula] = [];
        assignmentsByAula[a.ID_Aula].push(a);
        const p = userMap[a.LP_Profesor];
        if (p) profByAulaMat[`${a.ID_Aula}::${a.ID_Materia}`] = `${p.Apellido}, ${p.Nombre}`;
      });

      const bajas = students.filter(s => String(s.Estado || '').toLowerCase() === 'baja').map(s => {
        const au = aulaMap[s.ID_Aula] || {};
        return { LP: s.LP, Apellido: s.Apellido, Nombre: s.Nombre, Genero: s.Genero || '', Especialidad: s.Especialidad || au.Especialidad || '', ID_Aula: s.ID_Aula, Nombre_Aula: au.Nombre_Aula || s.ID_Aula };
      });

      const activeStudents = students.filter(s => String(s.Estado || '').toLowerCase() !== 'baja');
      const studentMap = {}; activeStudents.forEach(s => { studentMap[s.LP] = s; });

      const gradeByStudentMat = {};
      grades.forEach(g => {
        const st = studentMap[g.LP_Alumno];
        if (!st) return;
        if (g.ID_Aula && st.ID_Aula !== g.ID_Aula) return;
        gradeByStudentMat[`${g.LP_Alumno}::${g.ID_Materia}`] = g;
      });

      const promocionalesAFinal = [];
      const aplazadosByStudent = {};
      const faltantesPorNota = { P1_N1: [], P1_N2: [], P2_N1: [], P2_N2: [], FINAL: [], REC_FINAL: [] };
      const generalAcc = {};
      const p1Acc = {};

      Object.values(gradeByStudentMat).forEach(g => {
        const st = studentMap[g.LP_Alumno];
        const au = aulaMap[st.ID_Aula] || {};
        const esp = st.Especialidad || au.Especialidad || '';
        const mat = matMap[g.ID_Materia];
        if (!mat || (esp && String(mat[esp] || 'SI').toUpperCase() !== 'SI')) return;
        const calc = calcGradeSummary(g, mat, cfg);
        const profNombre = profByAulaMat[`${st.ID_Aula}::${g.ID_Materia}`] || 'Sin asignar';

        const p1Apl = calc.promP1 !== '' && Number(calc.promP1) < minParcial;
        const p2Apl = calc.promP2 !== '' && Number(calc.promP2) < minParcial;
        if (p1Apl || p2Apl) {
          const notas = [];
          if (p1Apl) notas.push(`Prom. Período 1: ${calc.promP1}`);
          if (p2Apl) notas.push(`Prom. Período 2: ${calc.promP2}`);
          if (!aplazadosByStudent[st.LP]) aplazadosByStudent[st.LP] = { LP: st.LP, Apellido: st.Apellido, Nombre: st.Nombre, Especialidad: esp, items: [] };
          aplazadosByStudent[st.LP].items.push({ Nombre_Aula: au.Nombre_Aula || st.ID_Aula, Nombre_Materia: mat.Nombre_Materia, Profesor: profNombre, Nota_Aplazada: notas.join(' · ') });
        }

        if (calc.requiereFinal) {
          promocionalesAFinal.push({
            LP: st.LP, Apellido: st.Apellido, Nombre: st.Nombre,
            Nombre_Aula: au.Nombre_Aula || st.ID_Aula, Especialidad: esp,
            Nombre_Materia: mat.Nombre_Materia, Profesor: profNombre,
            Prom_P1: calc.promP1, Prom_P2: calc.promP2, Promedio_Parcial: calc.promedioParcial, Condicion: calc.condicion
          });
        }

        if (!generalAcc[st.LP]) generalAcc[st.LP] = { st, au, sum: 0, n: 0, hasFailedFinal: false, hasApprovedRecFinal: false };
        if (calc.promedioFinal !== '') { generalAcc[st.LP].sum += Number(calc.promedioFinal); generalAcc[st.LP].n += 1; }
        const recNum = parseGradeNumber(g.REC_FINAL);
        if (calc.finalDesaprobado) {
          generalAcc[st.LP].hasFailedFinal = true;
          if (recNum !== null && recNum >= minAprob) generalAcc[st.LP].hasApprovedRecFinal = true;
        }
        if (calc.promP1 !== '') {
          if (!p1Acc[st.LP]) p1Acc[st.LP] = { st, au, sum: 0, n: 0 };
          p1Acc[st.LP].sum += Number(calc.promP1);
          p1Acc[st.LP].n += 1;
        }
      });

      activeStudents.forEach(st => {
        if (!st.ID_Aula) return;
        const au = aulaMap[st.ID_Aula] || {};
        const esp = st.Especialidad || au.Especialidad || '';
        const aulaAsgs = assignmentsByAula[st.ID_Aula] || [];
        const matIds = Array.from(new Set(
          aulaAsgs.length > 0
            ? aulaAsgs.map(a => a.ID_Materia)
            : subjects.filter(m => String(m.Activa || 'SI').toUpperCase() === 'SI').map(m => m.ID_Materia)
        ));
        matIds.forEach(matId => {
          const mat = matMap[matId];
          if (!mat || (esp && String(mat[esp] || 'SI').toUpperCase() !== 'SI')) return;
          const g = gradeByStudentMat[`${st.LP}::${matId}`] || {};
          const calc = calcGradeSummary(g, mat, cfg);
          const base = { LP: st.LP, Apellido: st.Apellido, Nombre: st.Nombre, Nombre_Aula: au.Nombre_Aula || st.ID_Aula, Especialidad: esp, Nombre_Materia: mat.Nombre_Materia, Profesor: profByAulaMat[`${st.ID_Aula}::${matId}`] || 'Sin asignar' };
          ['P1_N1', 'P1_N2', 'P2_N1', 'P2_N2'].forEach(col => {
            if (String(g[col] ?? '').trim() === '') faltantesPorNota[col].push(Object.assign({}, base));
          });
          if (calc.requiereFinal && String(g.FINAL ?? '').trim() === '') faltantesPorNota.FINAL.push(Object.assign({}, base));
          if (!calc.promociono && calc.finalDesaprobado && String(g.REC_FINAL ?? '').trim() === '') faltantesPorNota.REC_FINAL.push(Object.assign({}, base));
        });
      });

      const ordenMerito = Object.values(generalAcc)
        .filter(x => x.n > 0)
        .map(x => {
          const prom = round3(x.sum / x.n);
          const tier = !x.hasFailedFinal ? 1 : (x.hasApprovedRecFinal ? 2 : 3);
          return { LP: x.st.LP, Apellido: x.st.Apellido, Nombre: x.st.Nombre, Nombre_Aula: x.au.Nombre_Aula || x.st.ID_Aula, Especialidad: x.st.Especialidad || x.au.Especialidad || '', Promedio_General: prom, Promedio_Final: prom, Materias_Evaluadas: x.n, _tier: tier };
        })
        .sort((a, b) => a._tier !== b._tier ? a._tier - b._tier : b.Promedio_Final - a.Promedio_Final)
        .map((r, i) => ({ Puesto: i + 1, LP: r.LP, Apellido: r.Apellido, Nombre: r.Nombre, Nombre_Aula: r.Nombre_Aula, Especialidad: r.Especialidad, Promedio_General: r.Promedio_General, Promedio_Final: r.Promedio_Final, Materias_Evaluadas: r.Materias_Evaluadas }));

      const dragoneantes = Object.values(p1Acc)
        .map(x => ({ LP: x.st.LP, Apellido: x.st.Apellido, Nombre: x.st.Nombre, Nombre_Aula: x.au.Nombre_Aula || x.st.ID_Aula, Especialidad: x.st.Especialidad || x.au.Especialidad || '', Promedio_P1: round3(x.sum / x.n), Materias_P1: x.n }))
        .sort((a, b) => b.Promedio_P1 - a.Promedio_P1)
        .map((r, i) => Object.assign({ Puesto: i + 1 }, r));

      return { promocionalesAFinal, aplazados: Object.values(aplazadosByStudent), ordenMerito, dragoneantes, faltantesPorNota, bajas };
    }

    case 'getConfig':
      return await getConfigMap();

    case 'saveConfig': {
      const updates = Object.assign({}, payload.config || {});
      if (updates.borrarEscudo) updates.Escudo = '';
      delete updates.borrarEscudo;
      await setDoc(doc(db, COLS.config, 'global'), updates, { merge: true });
      return await getConfigMap();
    }

    case 'blanqueoAnual':
    case 'executeAnnualReset': {
      if (String(payload.confirmText || '').trim().toUpperCase() !== 'BLANQUEAR') {
        throw new Error('Debe escribir BLANQUEAR para confirmar el blanqueo anual.');
      }
      await Promise.all([
        deleteCollectionDocs(COLS.students),
        deleteCollectionDocs(COLS.grades),
        deleteCollectionDocs(COLS.attendance)
      ]);
      return { ok: true };
    }

    case 'getChaperoForAula': {
      const idAula = String(payload.ID_Aula || '').trim();
      const qSnap = idAula
        ? await getDocs(query(collection(db, COLS.chapero), where('ID_Aula', '==', idAula)))
        : await getDocs(collection(db, COLS.chapero));
      return qSnap.docs.map(d => d.data());
    }

    case 'saveChaperoForAula': {
      const idAula = String(payload.ID_Aula || '').trim();
      const slots = Array.isArray(payload.slots) ? payload.slots : [];
      if (!idAula) throw new Error('Falta ID_Aula.');
      const oldSnap = await getDocs(query(collection(db, COLS.chapero), where('ID_Aula', '==', idAula)));
      const batch = writeBatch(db);
      oldSnap.docs.forEach(d => batch.delete(d.ref));
      slots.filter(s => s && s.Dia && s.Hora && s.ID_Materia).forEach(s => {
        const docId = `${idAula}__${s.Dia}__${s.Hora}`;
        batch.set(doc(db, COLS.chapero, docId), {
          ID_Aula: idAula,
          Dia: String(s.Dia).trim(),
          Hora: Number(s.Hora),
          ID_Materia: String(s.ID_Materia).trim()
        });
      });
      await batch.commit();
      return { ok: true };
    }

    case 'getBedelWorkspace': {
      const lp = String((sessionUser && sessionUser.LP) || '').trim();
      const classrooms = await fbCall('listClassrooms', {}, sessionUser);
      const aula = classrooms.find(c => c.LP_Bedel === lp || c.LP_Subbedel === lp);
      if (!aula) throw new Error('No tenés un aula asignada como Bedel o Sub-bedel.');
      const today = getTodayStr();
      const [students, attSnap] = await Promise.all([
        fbCall('listStudents', {}, sessionUser),
        getDocs(query(collection(db, COLS.attendance), where('ID_Aula', '==', aula.ID_Aula), where('Fecha', '==', today)))
      ]);
      return {
        classroom: aula,
        rolPuesto: aula.LP_Bedel === lp ? 'Bedel' : 'Sub-bedel',
        today,
        students: students.filter(s => s.ID_Aula === aula.ID_Aula && String(s.Estado || 'Alta').toLowerCase() !== 'baja'),
        savedToday: attSnap.docs.map(d => d.data())
      };
    }

    case 'saveAttendanceBatch': {
      const items = Array.isArray(payload.items) ? payload.items : [];
      if (items.length === 0) throw new Error('No hay ausencias en el borrador para guardar.');
      const batch = writeBatch(db);
      const today = getTodayStr();
      items.forEach(item => {
        const id = `${today}_${item.LP}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        batch.set(doc(db, COLS.attendance, id), {
          Fecha: item.Fecha || today,
          LP: String(item.LP || '').trim(),
          Apellido_Nombre: String(item.Apellido_Nombre || '').trim(),
          ID_Aula: String(item.ID_Aula || '').trim(),
          Nombre_Aula: String(item.Nombre_Aula || '').trim(),
          Motivo: String(item.Motivo || '').trim()
        });
      });
      await batch.commit();
      return { ok: true, savedCount: items.length };
    }

    case 'getAttendanceOverview': {
      const [classrooms, records, users] = await Promise.all([
        fbCall('listClassrooms', {}, sessionUser),
        readAllDocs(COLS.attendance),
        fbCall('listUsers', {}, sessionUser)
      ]);
      const countByAula = {};
      const datesSet = new Set();
      records.forEach(r => {
        if (r.Fecha) datesSet.add(r.Fecha);
        if (r.ID_Aula) countByAula[r.ID_Aula] = (countByAula[r.ID_Aula] || 0) + 1;
      });
      return {
        classrooms: classrooms.map(c => Object.assign({}, c, { totalAusencias: countByAula[c.ID_Aula] || 0 })),
        bedelUsers: users.filter(u => u.Rol === 'bedel'),
        availableDates: Array.from(datesSet).sort((a, b) => b.localeCompare(a)),
        totalRecords: records.length
      };
    }

    case 'getAttendanceClassroomDetail': {
      const idAula = String(payload.ID_Aula || '').trim();
      const [classrooms, attSnap] = await Promise.all([
        fbCall('listClassrooms', {}, sessionUser),
        getDocs(query(collection(db, COLS.attendance), where('ID_Aula', '==', idAula)))
      ]);
      const aula = classrooms.find(c => c.ID_Aula === idAula);
      if (!aula) throw new Error('Aula no encontrada.');
      const records = attSnap.docs.map(d => d.data()).sort((a, b) => String(b.Fecha).localeCompare(String(a.Fecha)));
      const sumMap = {};
      records.forEach(r => {
        if (!sumMap[r.LP]) sumMap[r.LP] = { LP: r.LP, Apellido_Nombre: r.Apellido_Nombre, totalFaltas: 0, ultimaFecha: r.Fecha };
        sumMap[r.LP].totalFaltas += 1;
        if (r.Fecha > sumMap[r.LP].ultimaFecha) sumMap[r.LP].ultimaFecha = r.Fecha;
      });
      return { classroom: aula, records, studentsSummary: Object.values(sumMap).sort((a, b) => b.totalFaltas - a.totalFaltas) };
    }

    case 'getAttendanceByDateReport': {
      const fecha = String(payload.fecha || '').trim();
      const idAula = String(payload.ID_Aula || 'ALL').trim();
      const [classrooms, attSnap] = await Promise.all([
        fbCall('listClassrooms', {}, sessionUser),
        getDocs(query(collection(db, COLS.attendance), where('Fecha', '==', fecha)))
      ]);
      const aula = idAula !== 'ALL' ? classrooms.find(c => c.ID_Aula === idAula) : null;
      const records = attSnap.docs.map(d => d.data()).filter(r => idAula === 'ALL' || r.ID_Aula === idAula);
      return { fecha, ID_Aula: idAula, Nombre_Aula: idAula === 'ALL' ? 'Todas las aulas' : (aula ? aula.Nombre_Aula : idAula), records };
    }

    case 'getStudentAttendanceDetail': {
      const lp = String(payload.LP || '').trim();
      const [stSnap, attSnap] = await Promise.all([
        getDoc(doc(db, COLS.students, lp)),
        getDocs(query(collection(db, COLS.attendance), where('LP', '==', lp)))
      ]);
      const st = stSnap.exists() ? stSnap.data() : { LP: lp };
      const records = attSnap.docs.map(d => d.data()).sort((a, b) => String(b.Fecha).localeCompare(String(a.Fecha)));
      return { student: st, totalFaltas: records.length, records };
    }

    default:
      throw new Error('Acción no implementada en Firestore: ' + action);
  }
}