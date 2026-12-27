/**
 * AdminKelas - Backend Google Apps Script (Web App API)
 * Database: Google Sheets (7 Tab Otomatis: Settings, Classes, Students, Attendance, Assessments, Grades, Journals)
 */

const SHEETS_SCHEMA = {
  Settings: ['key', 'value', 'updated_at'],
  Classes: ['id', 'nama_kelas', 'keterangan', 'created_at'],
  Students: ['id', 'class_id', 'nis', 'nisn', 'nama_lengkap', 'created_at'],
  Attendance: ['id', 'class_id', 'student_id', 'tanggal', 'tahun_ajaran', 'semester', 'status', 'updated_at'],
  Assessments: ['id', 'class_id', 'tahun_ajaran', 'semester', 'tipe', 'judul', 'deskripsi', 'tanggal', 'created_at'],
  Grades: ['id', 'assessment_id', 'class_id', 'student_id', 'nilai', 'updated_at'],
  Journals: ['id', 'class_id', 'tahun_ajaran', 'semester', 'tanggal', 'materi', 'keterangan', 'created_at', 'updated_at']
};

const DEFAULT_SETTINGS = {
  pemda: 'Pemerintah Provinsi Banten',
  sekolah: 'SMA Negeri 1 Contoh',
  tahun_ajaran: '2026/2027',
  semester: 'Ganjil',
  kepsek_nama: '',
  kepsek_nip: '',
  guru_nama: '',
  guru_nip: '',
  mapel: '',
  kota_ttd: 'Tangerang',
  bobot_lh: '20',
  bobot_uh: '30',
  bobot_pts: '25',
  bobot_pas: '25',
  kkm: '75'
};

const DEFAULT_INITIAL_PIN = '123456';
const TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 hari (otomatis diperpanjang tiap sinkronisasi)

function doGet(e) {
  try {
    ensureDatabase_();
    const params = (e && e.parameter) ? e.parameter : {};
    const action = params.action || 'ping';

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        app: 'AdminKelas Web App API',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'loadAll') {
      requireAuth_(params.token);
      return jsonResponse_({
        ok: true,
        token: createToken_(getAppPin_()),
        data: getAllData_()
      });
    }

    return jsonResponse_({ ok: false, error: 'Action GET tidak dikenali: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  let lock = null;
  try {
    ensureDatabase_();
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('Body request kosong.');
    }

    const body = JSON.parse(e.postData.contents);
    const action = String(body.action || '');

    if (action === 'login') {
      const inputPin = String(body.pin || '');
      const currentPin = getAppPin_();
      if (!constantTimeEquals_(inputPin, currentPin)) {
        return jsonResponse_({ ok: false, error: 'PIN / Password tidak valid.' });
      }
      const token = createToken_(currentPin);
      return jsonResponse_({ ok: true, token: token, data: getAllData_() });
    }

    requireAuth_(body.token);

    if (action === 'loadAll') {
      return jsonResponse_({
        ok: true,
        token: createToken_(getAppPin_()),
        data: getAllData_()
      });
    }

    lock = LockService.getScriptLock();
    lock.waitLock(15000);

    let result = null;
    switch (action) {
      case 'saveSettings':
        result = handleSaveSettings_(body.settings || {});
        break;
      case 'changePin':
        result = handleChangePin_(body.oldPin, body.newPin);
        break;
      case 'saveClass':
        result = handleSaveClass_(body.payload || {});
        break;
      case 'deleteClass':
        result = handleDeleteClass_(body.id);
        break;
      case 'saveStudent':
        result = handleSaveStudent_(body.payload || {});
        break;
      case 'deleteStudent':
        result = handleDeleteStudent_(body.id);
        break;
      case 'deleteStudentsBatch':
        result = handleDeleteStudentsBatch_(body.ids || []);
        break;
      case 'deleteStudentsByClass':
        result = handleDeleteStudentsByClass_(body.class_id);
        break;
      case 'importStudents':
        result = handleImportStudents_(body.class_id, body.students || []);
        break;
      case 'saveAttendance':
        result = handleSaveAttendance_(body.payload || {});
        break;
      case 'deleteAttendanceDate':
        result = handleDeleteAttendanceDate_(body.class_id, body.tanggal);
        break;
      case 'saveAssessment':
        result = handleSaveAssessment_(body.payload || {});
        break;
      case 'saveGrades':
        result = handleSaveGrades_(body.payload || {});
        break;
      case 'deleteAssessment':
        result = handleDeleteAssessment_(body.id);
        break;
      case 'saveJournal':
        result = handleSaveJournal_(body.payload || {});
        break;
      case 'deleteJournal':
        result = handleDeleteJournal_(body.id);
        break;
      default:
        throw new Error('Action POST tidak dikenali: ' + action);
    }

    const refreshedToken = (action === 'changePin' && result && result.token)
      ? result.token
      : createToken_(getAppPin_());

    return jsonResponse_({ ok: true, token: refreshedToken, result: result, data: getAllData_() });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (_) {}
    }
  }
}

/* ==================== AUTH & SECURITY ==================== */

function getAppPin_() {
  const props = PropertiesService.getScriptProperties();
  let pin = props.getProperty('APP_PIN');
  if (!pin) {
    pin = DEFAULT_INITIAL_PIN;
    props.setProperty('APP_PIN', pin);
  }
  return pin;
}

function getTokenSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('TOKEN_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + '-' + Utilities.getUuid();
    props.setProperty('TOKEN_SECRET', secret);
  }
  return secret;
}

function createToken_(pin) {
  const payloadObj = {
    exp: Date.now() + TOKEN_TTL_MS,
    n: Utilities.getUuid().slice(0, 8)
  };
  const payloadB64 = Utilities.base64EncodeWebSafe(JSON.stringify(payloadObj));
  const sigBytes = Utilities.computeHmacSha256Signature(payloadB64, getTokenSecret_() + '|' + pin);
  const sigB64 = Utilities.base64EncodeWebSafe(sigBytes);
  return payloadB64 + '.' + sigB64;
}

function requireAuth_(token) {
  if (!token || typeof token !== 'string' || token.indexOf('.') === -1) {
    throw new Error('UNAUTHORIZED: Sesi tidak valid. Silakan login kembali.');
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new Error('UNAUTHORIZED: Format token salah.');
  }
  const payloadB64 = parts[0];
  const sigB64 = parts[1];
  const expectedSigBytes = Utilities.computeHmacSha256Signature(payloadB64, getTokenSecret_() + '|' + getAppPin_());
  const expectedSigB64 = Utilities.base64EncodeWebSafe(expectedSigBytes);

  if (!constantTimeEquals_(sigB64, expectedSigB64)) {
    throw new Error('UNAUTHORIZED: Sesi berakhir atau PIN telah berubah.');
  }

  const jsonStr = Utilities.newBlob(Utilities.base64DecodeWebSafe(payloadB64)).getDataAsString();
  const payload = JSON.parse(jsonStr);
  if (!payload.exp || Date.now() > Number(payload.exp)) {
    throw new Error('UNAUTHORIZED: Sesi telah kedaluwarsa. Silakan login kembali.');
  }
}

function constantTimeEquals_(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function handleChangePin_(oldPin, newPin) {
  const currentPin = getAppPin_();
  if (!constantTimeEquals_(String(oldPin || ''), currentPin)) {
    throw new Error('PIN lama tidak sesuai.');
  }
  const cleanNew = String(newPin || '').trim();
  if (cleanNew.length < 4) {
    throw new Error('PIN baru minimal 4 karakter.');
  }
  PropertiesService.getScriptProperties().setProperty('APP_PIN', cleanNew);
  return { token: createToken_(cleanNew) };
}

/* ==================== DATABASE HELPERS ==================== */

function ensureDatabase_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetNames = Object.keys(SHEETS_SCHEMA);

  sheetNames.forEach(function(name) {
    let sheet = ss.getSheetByName(name);
    const headers = SHEETS_SCHEMA[name];
    if (!sheet) {
      sheet = ss.insertSheet(name);
      const headerRange = sheet.getRange(1, 1, 1, headers.length);
      headerRange.setNumberFormat('@');
      headerRange.setValues([headers]);
      headerRange.setFontWeight('bold');
      sheet.setFrozenRows(1);
    } else if (sheet.getLastRow() === 0) {
      const headerRange = sheet.getRange(1, 1, 1, headers.length);
      headerRange.setNumberFormat('@');
      headerRange.setValues([headers]);
      headerRange.setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  });

  const settingsSheet = ss.getSheetByName('Settings');
  const existingRows = readRows_(settingsSheet, SHEETS_SCHEMA.Settings);
  const existingMap = {};
  existingRows.forEach(function(r) { existingMap[r.key] = true; });

  const now = new Date().toISOString();
  let changed = false;
  Object.keys(DEFAULT_SETTINGS).forEach(function(k) {
    if (!existingMap[k]) {
      existingRows.push({ key: k, value: DEFAULT_SETTINGS[k], updated_at: now });
      changed = true;
    }
  });
  if (changed) {
    writeRows_(settingsSheet, SHEETS_SCHEMA.Settings, existingRows);
  }
}

function getSheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(name);
  if (!sheet) throw new Error('Tab sheet tidak ditemukan: ' + name);
  return sheet;
}

function cleanTextValue_(val) {
  if (val === null || val === undefined) return '';
  let s = String(val);
  if (s.charAt(0) === "'") s = s.slice(1);
  return s;
}

function readRows_(sheet, headers) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const raw = sheet.getRange(2, 1, lastRow - 1, headers.length).getDisplayValues();
  const list = [];
  for (let i = 0; i < raw.length; i++) {
    const row = raw[i];
    if (row.every(function(cell) { return String(cell).trim() === ''; })) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = cleanTextValue_(row[c]);
    }
    list.push(obj);
  }
  return list;
}

function writeRows_(sheet, headers, objects) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, headers.length).clearContent();
  }
  if (!objects || objects.length === 0) {
    SpreadsheetApp.flush();
    return;
  }
  const matrix = objects.map(function(obj) {
    return headers.map(function(h) {
      const v = obj[h];
      return (v === null || v === undefined) ? '' : String(v);
    });
  });
  const targetRange = sheet.getRange(2, 1, matrix.length, headers.length);
  targetRange.setNumberFormat('@');
  targetRange.setValues(matrix);
  SpreadsheetApp.flush();
}

function getAllData_() {
  const settingsList = readRows_(getSheet_('Settings'), SHEETS_SCHEMA.Settings);
  const settings = {};
  Object.keys(DEFAULT_SETTINGS).forEach(function(k) {
    settings[k] = DEFAULT_SETTINGS[k];
  });
  settingsList.forEach(function(item) {
    if (item.key) settings[item.key] = item.value;
  });

  return {
    settings: settings,
    classes: readRows_(getSheet_('Classes'), SHEETS_SCHEMA.Classes),
    students: readRows_(getSheet_('Students'), SHEETS_SCHEMA.Students),
    attendance: readRows_(getSheet_('Attendance'), SHEETS_SCHEMA.Attendance),
    assessments: readRows_(getSheet_('Assessments'), SHEETS_SCHEMA.Assessments),
    grades: readRows_(getSheet_('Grades'), SHEETS_SCHEMA.Grades),
    journals: readRows_(getSheet_('Journals'), SHEETS_SCHEMA.Journals)
  };
}

function makeId_(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}

/* ==================== CRUD HANDLERS ==================== */

function handleSaveSettings_(incoming) {
  const sheet = getSheet_('Settings');
  const rows = readRows_(sheet, SHEETS_SCHEMA.Settings);
  const map = {};
  rows.forEach(function(r) { map[r.key] = r.value; });

  Object.keys(incoming).forEach(function(k) {
    if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, k)) {
      map[k] = String(incoming[k] ?? '').trim();
    }
  });

  const bLh = Number(map.bobot_lh || 0);
  const bUh = Number(map.bobot_uh || 0);
  const bPts = Number(map.bobot_pts || 0);
  const bPas = Number(map.bobot_pas || 0);
  const totalBobot = Math.round((bLh + bUh + bPts + bPas) * 100) / 100;
  if (totalBobot !== 100) {
    throw new Error('Total bobot persentase harus tepat 100% (saat ini: ' + totalBobot + '%).');
  }

  const kkm = Number(map.kkm || 0);
  if (isNaN(kkm) || kkm < 0 || kkm > 100) {
    throw new Error('Nilai KKM harus berada di antara 0 sampai 100.');
  }

  const now = new Date().toISOString();
  const updatedRows = Object.keys(map).map(function(k) {
    return { key: k, value: map[k], updated_at: now };
  });
  writeRows_(sheet, SHEETS_SCHEMA.Settings, updatedRows);
  return { saved: true };
}

function handleSaveClass_(payload) {
  const namaKelas = String(payload.nama_kelas || '').trim();
  const keterangan = String(payload.keterangan || '').trim();
  if (!namaKelas) throw new Error('Nama kelas wajib diisi.');

  const sheet = getSheet_('Classes');
  const classes = readRows_(sheet, SHEETS_SCHEMA.Classes);
  const id = String(payload.id || '').trim();

  const duplicate = classes.find(function(c) {
    return c.nama_kelas.toLowerCase() === namaKelas.toLowerCase() && c.id !== id;
  });
  if (duplicate) throw new Error('Kelas "' + namaKelas + '" sudah terdaftar.');

  const now = new Date().toISOString();
  if (id) {
    const idx = classes.findIndex(function(c) { return c.id === id; });
    if (idx === -1) throw new Error('Data kelas tidak ditemukan.');
    classes[idx].nama_kelas = namaKelas;
    classes[idx].keterangan = keterangan;
  } else {
    classes.push({
      id: makeId_('cls'),
      nama_kelas: namaKelas,
      keterangan: keterangan,
      created_at: now
    });
  }

  classes.sort(function(a, b) { return a.nama_kelas.localeCompare(b.nama_kelas, 'id'); });
  writeRows_(sheet, SHEETS_SCHEMA.Classes, classes);
  return { saved: true };
}

function handleDeleteClass_(classId) {
  const id = String(classId || '').trim();
  if (!id) throw new Error('ID kelas tidak valid.');

  const clsSheet = getSheet_('Classes');
  const stdSheet = getSheet_('Students');
  const attSheet = getSheet_('Attendance');
  const assSheet = getSheet_('Assessments');
  const grdSheet = getSheet_('Grades');
  const jrnSheet = getSheet_('Journals');

  writeRows_(clsSheet, SHEETS_SCHEMA.Classes,
    readRows_(clsSheet, SHEETS_SCHEMA.Classes).filter(function(r) { return r.id !== id; }));
  writeRows_(stdSheet, SHEETS_SCHEMA.Students,
    readRows_(stdSheet, SHEETS_SCHEMA.Students).filter(function(r) { return r.class_id !== id; }));
  writeRows_(attSheet, SHEETS_SCHEMA.Attendance,
    readRows_(attSheet, SHEETS_SCHEMA.Attendance).filter(function(r) { return r.class_id !== id; }));
  writeRows_(assSheet, SHEETS_SCHEMA.Assessments,
    readRows_(assSheet, SHEETS_SCHEMA.Assessments).filter(function(r) { return r.class_id !== id; }));
  writeRows_(grdSheet, SHEETS_SCHEMA.Grades,
    readRows_(grdSheet, SHEETS_SCHEMA.Grades).filter(function(r) { return r.class_id !== id; }));
  writeRows_(jrnSheet, SHEETS_SCHEMA.Journals,
    readRows_(jrnSheet, SHEETS_SCHEMA.Journals).filter(function(r) { return r.class_id !== id; }));

  return { deleted: true };
}

function handleSaveStudent_(payload) {
  const classId = String(payload.class_id || '').trim();
  const nama = String(payload.nama_lengkap || '').trim();
  const nis = String(payload.nis ?? '').trim();
  const nisn = String(payload.nisn ?? '').trim();
  const id = String(payload.id || '').trim();

  if (!classId) throw new Error('Kelas belum dipilih.');
  if (!nama) throw new Error('Nama lengkap siswa wajib diisi.');

  const sheet = getSheet_('Students');
  const students = readRows_(sheet, SHEETS_SCHEMA.Students);
  const now = new Date().toISOString();

  if (id) {
    const idx = students.findIndex(function(s) { return s.id === id; });
    if (idx === -1) throw new Error('Data siswa tidak ditemukan.');
    students[idx].class_id = classId;
    students[idx].nis = nis;
    students[idx].nisn = nisn;
    students[idx].nama_lengkap = nama;
  } else {
    students.push({
      id: makeId_('std'),
      class_id: classId,
      nis: nis,
      nisn: nisn,
      nama_lengkap: nama,
      created_at: now
    });
  }

  students.sort(function(a, b) {
    if (a.class_id !== b.class_id) return a.class_id.localeCompare(b.class_id);
    return a.nama_lengkap.localeCompare(b.nama_lengkap, 'id');
  });
  writeRows_(sheet, SHEETS_SCHEMA.Students, students);
  return { saved: true };
}

function handleDeleteStudent_(studentId) {
  const id = String(studentId || '').trim();
  if (!id) throw new Error('ID siswa tidak valid.');
  return handleDeleteStudentsBatch_([id]);
}

function handleDeleteStudentsBatch_(ids) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new Error('Tidak ada siswa yang dipilih untuk dihapus.');
  }
  const idMap = {};
  let countReq = 0;
  ids.forEach(function(raw) {
    const clean = String(raw || '').trim();
    if (clean && !idMap[clean]) {
      idMap[clean] = true;
      countReq++;
    }
  });
  if (countReq === 0) throw new Error('Daftar ID siswa kosong.');

  const stdSheet = getSheet_('Students');
  const attSheet = getSheet_('Attendance');
  const grdSheet = getSheet_('Grades');

  const allStudents = readRows_(stdSheet, SHEETS_SCHEMA.Students);
  const remainingStudents = allStudents.filter(function(r) { return !idMap[r.id]; });
  const deletedCount = allStudents.length - remainingStudents.length;

  writeRows_(stdSheet, SHEETS_SCHEMA.Students, remainingStudents);
  writeRows_(attSheet, SHEETS_SCHEMA.Attendance,
    readRows_(attSheet, SHEETS_SCHEMA.Attendance).filter(function(r) { return !idMap[r.student_id]; }));
  writeRows_(grdSheet, SHEETS_SCHEMA.Grades,
    readRows_(grdSheet, SHEETS_SCHEMA.Grades).filter(function(r) { return !idMap[r.student_id]; }));

  return { deleted: deletedCount };
}

function handleDeleteStudentsByClass_(classId) {
  const cid = String(classId || '').trim();
  if (!cid) throw new Error('ID kelas tidak valid.');

  const stdSheet = getSheet_('Students');
  const allStudents = readRows_(stdSheet, SHEETS_SCHEMA.Students);
  const targetIds = allStudents
    .filter(function(r) { return r.class_id === cid; })
    .map(function(r) { return r.id; });

  if (targetIds.length === 0) {
    return { deleted: 0 };
  }
  return handleDeleteStudentsBatch_(targetIds);
}

function handleImportStudents_(classId, incomingList) {
  const cid = String(classId || '').trim();
  if (!cid) throw new Error('Kelas tujuan import wajib dipilih.');
  if (!Array.isArray(incomingList) || incomingList.length === 0) {
    throw new Error('Tidak ada data siswa untuk diimport.');
  }

  const sheet = getSheet_('Students');
  const students = readRows_(sheet, SHEETS_SCHEMA.Students);
  const now = new Date().toISOString();
  let added = 0;

  incomingList.forEach(function(item) {
    const nama = String(item.nama_lengkap || '').trim();
    if (!nama) return;
    const nis = String(item.nis ?? '').trim();
    const nisn = String(item.nisn ?? '').trim();
    students.push({
      id: makeId_('std'),
      class_id: cid,
      nis: nis,
      nisn: nisn,
      nama_lengkap: nama,
      created_at: now
    });
    added++;
  });

  if (added === 0) throw new Error('Tidak ada baris siswa valid (Nama Lengkap kosong).');

  students.sort(function(a, b) {
    if (a.class_id !== b.class_id) return a.class_id.localeCompare(b.class_id);
    return a.nama_lengkap.localeCompare(b.nama_lengkap, 'id');
  });
  writeRows_(sheet, SHEETS_SCHEMA.Students, students);
  return { imported: added };
}

function handleSaveAttendance_(payload) {
  const classId = String(payload.class_id || '').trim();
  const tanggal = String(payload.tanggal || '').trim();
  const tahunAjaran = String(payload.tahun_ajaran || '').trim();
  const semester = String(payload.semester || '').trim();
  const records = Array.isArray(payload.records) ? payload.records : [];

  if (!classId || !tanggal) throw new Error('Kelas dan tanggal absensi wajib diisi.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) throw new Error('Format tanggal harus YYYY-MM-DD.');

  const validStatuses = { H: true, S: true, I: true, A: true };
  const sheet = getSheet_('Attendance');
  const existing = readRows_(sheet, SHEETS_SCHEMA.Attendance);
  const indexMap = {};

  existing.forEach(function(row, idx) {
    if (row.class_id === classId && row.tanggal === tanggal) {
      indexMap[row.student_id] = idx;
    }
  });

  const now = new Date().toISOString();
  records.forEach(function(rec) {
    const sid = String(rec.student_id || '').trim();
    const st = String(rec.status || '').trim().toUpperCase();
    if (!sid || !validStatuses[st]) return;

    if (Object.prototype.hasOwnProperty.call(indexMap, sid)) {
      const i = indexMap[sid];
      existing[i].status = st;
      existing[i].tahun_ajaran = tahunAjaran || existing[i].tahun_ajaran;
      existing[i].semester = semester || existing[i].semester;
      existing[i].updated_at = now;
    } else {
      existing.push({
        id: makeId_('att'),
        class_id: classId,
        student_id: sid,
        tanggal: tanggal,
        tahun_ajaran: tahunAjaran,
        semester: semester,
        status: st,
        updated_at: now
      });
    }
  });

  writeRows_(sheet, SHEETS_SCHEMA.Attendance, existing);
  return { saved: records.length };
}

function handleDeleteAttendanceDate_(classId, tanggal) {
  const cid = String(classId || '').trim();
  const tgl = String(tanggal || '').trim();
  if (!cid || !tgl) throw new Error('Kelas dan tanggal wajib diisi.');

  const sheet = getSheet_('Attendance');
  const filtered = readRows_(sheet, SHEETS_SCHEMA.Attendance).filter(function(r) {
    return !(r.class_id === cid && r.tanggal === tgl);
  });
  writeRows_(sheet, SHEETS_SCHEMA.Attendance, filtered);
  return { deleted: true };
}

function handleSaveAssessment_(payload) {
  const classId = String(payload.class_id || '').trim();
  const tahunAjaran = String(payload.tahun_ajaran || '').trim();
  const semester = String(payload.semester || '').trim();
  const tipe = String(payload.tipe || '').trim().toUpperCase();
  const deskripsi = String(payload.deskripsi || '').trim();
  const tanggal = String(payload.tanggal || '').trim();
  let id = String(payload.id || '').trim();

  if (!classId || !tahunAjaran || !semester) {
    throw new Error('Kelas, Tahun Ajaran, dan Semester wajib dipilih.');
  }
  if (['LH', 'UH', 'PTS', 'PAS'].indexOf(tipe) === -1) {
    throw new Error('Tipe penilaian tidak valid.');
  }
  if (!tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    throw new Error('Tanggal penilaian wajib diisi (YYYY-MM-DD).');
  }

  const assSheet = getSheet_('Assessments');
  const assessments = readRows_(assSheet, SHEETS_SCHEMA.Assessments);

  const sameScope = assessments.filter(function(a) {
    return a.class_id === classId &&
      a.tahun_ajaran === tahunAjaran &&
      a.semester === semester &&
      a.tipe === tipe;
  });

  const now = new Date().toISOString();

  if (id) {
    const idx = assessments.findIndex(function(a) { return a.id === id; });
    if (idx === -1) throw new Error('Sesi penilaian tidak ditemukan.');
    assessments[idx].tanggal = tanggal;
    assessments[idx].deskripsi = deskripsi;
    if (payload.judul) assessments[idx].judul = String(payload.judul).trim();
  } else {
    if (tipe === 'UH' && sameScope.length >= 10) {
      throw new Error('Batas maksimal Ulangan Harian (UH) adalah 10 kali dalam 1 semester.');
    }
    if ((tipe === 'PTS' || tipe === 'PAS') && sameScope.length >= 1) {
      // Upsert langsung pada sesi tunggal PTS/PAS jika sudah ada
      const existingSingle = sameScope[0];
      id = existingSingle.id;
      const idx = assessments.findIndex(function(a) { return a.id === id; });
      assessments[idx].tanggal = tanggal;
      assessments[idx].deskripsi = deskripsi;
    } else {
      id = makeId_('ass');
      const nextNum = sameScope.length + 1;
      const autoTitle = (tipe === 'PTS') ? 'PTS / PSTS'
        : (tipe === 'PAS') ? 'PAS / PSAS'
        : tipe + ' ' + nextNum;
      assessments.push({
        id: id,
        class_id: classId,
        tahun_ajaran: tahunAjaran,
        semester: semester,
        tipe: tipe,
        judul: String(payload.judul || autoTitle).trim(),
        deskripsi: deskripsi,
        tanggal: tanggal,
        created_at: now
      });
    }
  }

  writeRows_(assSheet, SHEETS_SCHEMA.Assessments, assessments);

  if (Array.isArray(payload.grades)) {
    upsertGradesInternal_(id, classId, payload.grades);
  }

  return { assessment_id: id };
}

function handleSaveGrades_(payload) {
  const assessmentId = String(payload.assessment_id || '').trim();
  const classId = String(payload.class_id || '').trim();
  const records = Array.isArray(payload.records) ? payload.records : [];
  if (!assessmentId || !classId) throw new Error('ID penilaian dan kelas wajib diisi.');

  upsertGradesInternal_(assessmentId, classId, records);
  return { saved: records.length };
}

function upsertGradesInternal_(assessmentId, classId, records) {
  const grdSheet = getSheet_('Grades');
  const grades = readRows_(grdSheet, SHEETS_SCHEMA.Grades);
  const indexMap = {};

  grades.forEach(function(g, idx) {
    if (g.assessment_id === assessmentId) {
      indexMap[g.student_id] = idx;
    }
  });

  const now = new Date().toISOString();
  records.forEach(function(rec) {
    const sid = String(rec.student_id || '').trim();
    if (!sid) return;
    let rawVal = String(rec.nilai ?? '').trim().replace(',', '.');
    let cleanVal = '';
    if (rawVal !== '') {
      const num = Number(rawVal);
      if (isNaN(num) || num < 0 || num > 100) {
        throw new Error('Nilai harus berupa angka antara 0 sampai 100.');
      }
      cleanVal = String(Math.round((num + Number.EPSILON) * 100) / 100);
    }

    if (Object.prototype.hasOwnProperty.call(indexMap, sid)) {
      grades[indexMap[sid]].nilai = cleanVal;
      grades[indexMap[sid]].updated_at = now;
    } else if (cleanVal !== '') {
      grades.push({
        id: makeId_('grd'),
        assessment_id: assessmentId,
        class_id: classId,
        student_id: sid,
        nilai: cleanVal,
        updated_at: now
      });
    }
  });

  writeRows_(grdSheet, SHEETS_SCHEMA.Grades, grades);
}

function handleDeleteAssessment_(assessmentId) {
  const id = String(assessmentId || '').trim();
  if (!id) throw new Error('ID penilaian tidak valid.');

  const assSheet = getSheet_('Assessments');
  const grdSheet = getSheet_('Grades');

  writeRows_(assSheet, SHEETS_SCHEMA.Assessments,
    readRows_(assSheet, SHEETS_SCHEMA.Assessments).filter(function(a) { return a.id !== id; }));
  writeRows_(grdSheet, SHEETS_SCHEMA.Grades,
    readRows_(grdSheet, SHEETS_SCHEMA.Grades).filter(function(g) { return g.assessment_id !== id; }));

  return { deleted: true };
}

function handleSaveJournal_(payload) {
  const classId = String(payload.class_id || '').trim();
  const tahunAjaran = String(payload.tahun_ajaran || '').trim();
  const semester = String(payload.semester || '').trim();
  const tanggal = String(payload.tanggal || '').trim();
  const materi = String(payload.materi || '').trim();
  const keterangan = String(payload.keterangan || '').trim();
  const id = String(payload.id || '').trim();

  if (!classId) throw new Error('Kelas jurnal wajib dipilih.');
  if (!tanggal || !/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
    throw new Error('Tanggal jurnal wajib diisi (YYYY-MM-DD).');
  }
  if (!materi) throw new Error('Deskripsi materi pembelajaran wajib diisi.');

  const sheet = getSheet_('Journals');
  const journals = readRows_(sheet, SHEETS_SCHEMA.Journals);
  const now = new Date().toISOString();

  if (id) {
    const idx = journals.findIndex(function(j) { return j.id === id; });
    if (idx === -1) throw new Error('Catatan jurnal tidak ditemukan.');
    journals[idx].class_id = classId;
    journals[idx].tahun_ajaran = tahunAjaran || journals[idx].tahun_ajaran;
    journals[idx].semester = semester || journals[idx].semester;
    journals[idx].tanggal = tanggal;
    journals[idx].materi = materi;
    journals[idx].keterangan = keterangan;
    journals[idx].updated_at = now;
  } else {
    journals.push({
      id: makeId_('jrn'),
      class_id: classId,
      tahun_ajaran: tahunAjaran,
      semester: semester,
      tanggal: tanggal,
      materi: materi,
      keterangan: keterangan,
      created_at: now,
      updated_at: now
    });
  }

  journals.sort(function(a, b) {
    if (a.class_id !== b.class_id) return a.class_id.localeCompare(b.class_id);
    return a.tanggal.localeCompare(b.tanggal) || a.created_at.localeCompare(b.created_at);
  });
  writeRows_(sheet, SHEETS_SCHEMA.Journals, journals);
  return { saved: true };
}

function handleDeleteJournal_(journalId) {
  const id = String(journalId || '').trim();
  if (!id) throw new Error('ID jurnal tidak valid.');

  const sheet = getSheet_('Journals');
  writeRows_(sheet, SHEETS_SCHEMA.Journals,
    readRows_(sheet, SHEETS_SCHEMA.Journals).filter(function(j) { return j.id !== id; }));
  return { deleted: true };
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
