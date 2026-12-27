/**
 * AdminKelas - Frontend Application (GitHub Pages Static SPA)
 * Integrasi: Google Apps Script Web App API (doGet & doPost) + SheetJS (xlsx)
 */

// Isi URL deploy Google Apps Script (.../exec) di sini jika ingin langsung terhubung di GitHub Pages:
const DEFAULT_GAS_URL = '';

const STORAGE_KEYS = {
  GAS_URL: 'adminkelas_gas_url',
  TOKEN: 'adminkelas_session_token',
  CACHE_DATA: 'adminkelas_cached_data'
};

const state = {
  gasUrl: '',
  token: '',
  settings: {
    pemda: '',
    sekolah: '',
    tahun_ajaran: '2026/2027',
    semester: 'Ganjil',
    kepsek_nama: '',
    kepsek_nip: '',
    guru_nama: '',
    guru_nip: '',
    mapel: '',
    kota_ttd: '',
    bobot_lh: '20',
    bobot_uh: '30',
    bobot_pts: '25',
    bobot_pas: '25',
    kkm: '75'
  },
  classes: [],
  students: [],
  attendance: [],
  assessments: [],
  grades: [],
  journals: [],
  selectedClassId: '',
  selectedStudentIds: new Set(),
  activeGradeType: 'LH',
  selectedAssessmentId: '',
  filtersInitialized: false
};

/* ==================== UTILITIES ==================== */

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function currentMonthISO() {
  return todayISO().slice(0, 7);
}

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function formatNum(num, digits = 2) {
  if (num === null || num === undefined || num === '' || Number.isNaN(Number(num))) return '-';
  return Number(num).toFixed(digits);
}

function formatTanggalIndo(isoStr) {
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  const d = isoStr ? new Date(`${isoStr}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return isoStr || '';
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

function formatBulanIndo(ymStr) {
  if (!ymStr || !/^\d{4}-\d{2}$/.test(ymStr)) return ymStr || '';
  const months = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];
  const [y, m] = ymStr.split('-');
  return `${months[Number(m) - 1]} ${y}`;
}

function setLoading(active, message = 'Menyinkronkan ke Google Sheets...') {
  const overlay = $('loading-overlay');
  $('loading-text').textContent = message;
  overlay.hidden = !active;
}

function showToast(message, type = 'info') {
  const region = $('toast-region');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;

  const textSpan = document.createElement('span');
  textSpan.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Tutup notifikasi');
  closeBtn.textContent = '×';

  const supportsPopover = Object.hasOwn(HTMLElement.prototype, 'popover');

  let timerId = null;
  const removeToast = () => {
    clearTimeout(timerId);
    if (toast.isConnected) {
      toast.remove();
    }
    if (supportsPopover && region.children.length === 0) {
      try {
        if (region.matches(':popover-open')) region.hidePopover();
      } catch (_) {}
    }
  };

  const scheduleDismiss = () => {
    clearTimeout(timerId);
    timerId = setTimeout(() => {
      if (toast.contains(document.activeElement)) {
        scheduleDismiss();
        return;
      }
      removeToast();
    }, 4500);
  };

  closeBtn.addEventListener('click', removeToast);
  toast.addEventListener('focusout', scheduleDismiss);
  toast.append(textSpan, closeBtn);
  region.appendChild(toast);

  if (supportsPopover && !document.querySelector('dialog:modal')) {
    try {
      if (!region.matches(':popover-open')) region.showPopover();
    } catch (_) {}
  }

  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
  } else {
    $('sr-announcer').textContent = message;
  }

  scheduleDismiss();
}

function confirmAction(title, message) {
  return new Promise((resolve) => {
    const dlg = $('dialog-confirm');
    $('dlg-confirm-title').textContent = title;
    $('dlg-confirm-msg').textContent = message;
    dlg.returnValue = '';

    const onClose = () => {
      dlg.removeEventListener('close', onClose);
      const confirmed = dlg.returnValue === 'confirm';
      dlg.returnValue = '';
      resolve(confirmed);
    };
    dlg.addEventListener('close', onClose);
    dlg.showModal();
  });
}

/* ==================== API CLIENT (doGet & doPost CORS-SAFE) ==================== */

function getCleanGasUrl(raw) {
  return String(raw || '').trim();
}

async function apiGet(action, extraParams = {}) {
  if (!state.gasUrl) throw new Error('URL Google Apps Script belum diisi.');
  const url = new URL(state.gasUrl);
  url.searchParams.set('action', action);
  if (state.token) url.searchParams.set('token', state.token);
  Object.entries(extraParams).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'follow'
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} saat mengakses API.`);
  const json = await res.json();
  if (!json.ok) {
    handleAuthExpiry(json.error);
    throw new Error(json.error || 'Permintaan GET gagal.');
  }
  if (json.token) {
    state.token = json.token;
    localStorage.setItem(STORAGE_KEYS.TOKEN, json.token);
  }
  return json;
}

async function apiPost(action, payload = {}) {
  if (!state.gasUrl) throw new Error('URL Google Apps Script belum diisi.');
  // Content-Type: text/plain menghindari CORS OPTIONS preflight pada Google Apps Script
  const res = await fetch(state.gasUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action,
      token: state.token,
      ...payload
    })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} saat mengirim data ke API.`);
  const json = await res.json();
  if (!json.ok) {
    handleAuthExpiry(json.error);
    throw new Error(json.error || 'Permintaan POST gagal.');
  }
  if (json.token) {
    state.token = json.token;
    localStorage.setItem(STORAGE_KEYS.TOKEN, json.token);
  }
  return json;
}

function handleAuthExpiry(errMsg) {
  if (String(errMsg || '').startsWith('UNAUTHORIZED:')) {
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem(STORAGE_KEYS.CACHE_DATA);
    state.token = '';
    showLoginView();
  }
}

/* ==================== STATE HYDRATION & NAVIGATION ==================== */

function applyServerData(data, persist = true) {
  if (!data) return;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEYS.CACHE_DATA, JSON.stringify(data));
    } catch (_) {}
  }
  state.settings = { ...state.settings, ...(data.settings || {}) };
  state.classes = Array.isArray(data.classes) ? data.classes : [];
  state.students = Array.isArray(data.students) ? data.students : [];
  state.attendance = Array.isArray(data.attendance) ? data.attendance : [];
  state.assessments = Array.isArray(data.assessments) ? data.assessments : [];
  state.grades = Array.isArray(data.grades) ? data.grades : [];
  state.journals = Array.isArray(data.journals) ? data.journals : [];

  if (!state.selectedClassId || !state.classes.some((c) => c.id === state.selectedClassId)) {
    state.selectedClassId = state.classes[0]?.id || '';
  }

  // Bersihkan ID siswa terpilih yang sudah tidak ada di kelas aktif
  const validInClass = new Set(
    state.students
      .filter((s) => s.class_id === state.selectedClassId)
      .map((s) => s.id)
  );
  state.selectedStudentIds.forEach((id) => {
    if (!validInClass.has(id)) state.selectedStudentIds.delete(id);
  });

  if (!state.filtersInitialized) {
    $('recap-att-ta').value = state.settings.tahun_ajaran || '';
    $('recap-att-sem').value = state.settings.semester || 'Ganjil';
    $('grd-ta-input').value = state.settings.tahun_ajaran || '';
    $('grd-sem-select').value = state.settings.semester || 'Ganjil';
    $('rapor-ta-input').value = state.settings.tahun_ajaran || '';
    $('rapor-sem-select').value = state.settings.semester || 'Ganjil';
    $('jrn-ta-input').value = state.settings.tahun_ajaran || '';
    $('jrn-sem-select').value = state.settings.semester || 'Ganjil';
    state.filtersInitialized = true;
  }

  renderAll();
}

function showAppView() {
  $('login-view').hidden = true;
  $('app-shell').hidden = false;
}

function showLoginView() {
  $('app-shell').hidden = true;
  $('login-view').hidden = false;
}

function renderAll() {
  renderTopbar();
  renderSettingsForm();
  populateClassSelects();
  renderClassesAndStudents();
  renderAttendanceInput();
  renderAttendanceRecap();
  renderJournals();
  renderGradesWorkspace();
  renderRaporRecap();
}

function renderTopbar() {
  const s = state.settings;
  $('topbar-school').textContent = s.sekolah || 'Sekolah Belum Diatur';
  $('topbar-meta').textContent = `${s.mapel || 'Mata Pelajaran'} • TA ${s.tahun_ajaran || '-'} • Semester ${s.semester || '-'}`;
}

function populateClassSelects() {
  const selectIds = ['att-class-select', 'recap-att-class', 'jrn-class-select', 'grd-class-select', 'rapor-class-select'];
  selectIds.forEach((id) => {
    const sel = $(id);
    const prev = sel.value || state.selectedClassId;
    sel.innerHTML = '';
    if (state.classes.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- Belum ada kelas --';
      sel.appendChild(opt);
      return;
    }
    state.classes.forEach((cls) => {
      const opt = document.createElement('option');
      opt.value = cls.id;
      opt.textContent = cls.nama_kelas;
      sel.appendChild(opt);
    });
    if (state.classes.some((c) => c.id === prev)) {
      sel.value = prev;
    } else {
      sel.value = state.classes[0].id;
    }
  });

  if (!$('recap-att-ta').value) $('recap-att-ta').value = state.settings.tahun_ajaran;
  if (!$('jrn-ta-input').value) $('jrn-ta-input').value = state.settings.tahun_ajaran;
  if (!$('grd-ta-input').value) $('grd-ta-input').value = state.settings.tahun_ajaran;
  if (!$('rapor-ta-input').value) $('rapor-ta-input').value = state.settings.tahun_ajaran;
}

/* ==================== 1. PENGATURAN IDENTITAS, BOBOT & KKM ==================== */

function renderSettingsForm() {
  const s = state.settings;
  $('set-pemda').value = s.pemda || '';
  $('set-sekolah').value = s.sekolah || '';
  $('set-mapel').value = s.mapel || '';
  $('set-kota').value = s.kota_ttd || '';
  $('set-ta').value = s.tahun_ajaran || '';
  $('set-semester').value = s.semester || 'Ganjil';
  $('set-kepsek-nama').value = s.kepsek_nama || '';
  $('set-kepsek-nip').value = s.kepsek_nip || '';
  $('set-guru-nama').value = s.guru_nama || '';
  $('set-guru-nip').value = s.guru_nip || '';
  $('set-bobot-lh').value = s.bobot_lh ?? '20';
  $('set-bobot-uh').value = s.bobot_uh ?? '30';
  $('set-bobot-pts').value = s.bobot_pts ?? '25';
  $('set-bobot-pas').value = s.bobot_pas ?? '25';
  $('set-kkm').value = s.kkm ?? '75';
  updateWeightBadge();
}

function getWeightTotal() {
  const lh = Number($('set-bobot-lh').value || 0);
  const uh = Number($('set-bobot-uh').value || 0);
  const pts = Number($('set-bobot-pts').value || 0);
  const pas = Number($('set-bobot-pas').value || 0);
  return round2(lh + uh + pts + pas);
}

function updateWeightBadge() {
  const total = getWeightTotal();
  const badge = $('weight-total-badge');
  badge.textContent = `Total Bobot: ${total}%`;
  badge.className = total === 100 ? 'badge badge-ok' : 'badge badge-fail';
}

/* ==================== 2. KELAS & SISWA + EXCEL IMPORT ==================== */

function getStudentsByClass(classId) {
  return state.students
    .filter((s) => s.class_id === classId)
    .sort((a, b) => a.nama_lengkap.localeCompare(b.nama_lengkap, 'id'));
}

function renderClassesAndStudents() {
  const listEl = $('class-list');
  listEl.innerHTML = '';

  if (state.classes.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty-box';
    li.textContent = 'Belum ada kelas. Klik "+ Tambah Kelas".';
    listEl.appendChild(li);
  } else {
    state.classes.forEach((cls) => {
      const count = state.students.filter((s) => s.class_id === cls.id).length;
      const li = document.createElement('li');
      li.className = `class-item ${cls.id === state.selectedClassId ? 'active' : ''}`;
      li.innerHTML = `
        <button type="button" class="class-select-btn" data-select-class="${escapeHtml(cls.id)}">
          <strong>${escapeHtml(cls.nama_kelas)}</strong>
          <small>${count} siswa${cls.keterangan ? ' • ' + escapeHtml(cls.keterangan) : ''}</small>
        </button>
        <div class="toolbar-group">
          <button type="button" class="btn btn-ghost btn-sm" data-edit-class="${escapeHtml(cls.id)}" aria-label="Edit kelas ${escapeHtml(cls.nama_kelas)}">Edit</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-del-class="${escapeHtml(cls.id)}" aria-label="Hapus kelas ${escapeHtml(cls.nama_kelas)}">Hapus</button>
        </div>
      `;
      listEl.appendChild(li);
    });
  }

  const activeClass = state.classes.find((c) => c.id === state.selectedClassId);
  $('student-panel-title').textContent = activeClass
    ? `Daftar Siswa — ${activeClass.nama_kelas}`
    : 'Daftar Siswa';

  const hasClass = Boolean(activeClass);
  $('btn-add-student').disabled = !hasClass;
  $('excel-file-input').disabled = !hasClass;

  const query = $('student-search').value.trim().toLowerCase();
  const students = activeClass ? getStudentsByClass(activeClass.id) : [];
  const filtered = students.filter((s) =>
    !query ||
    s.nama_lengkap.toLowerCase().includes(query) ||
    String(s.nis).toLowerCase().includes(query) ||
    String(s.nisn).toLowerCase().includes(query)
  );

  $('btn-clear-class-students').disabled = !hasClass || students.length === 0;
  $('btn-clear-class-students').textContent = students.length > 0
    ? `Hapus Semua (${students.length})`
    : 'Hapus Semua';

  updateBulkStudentToolbar(students, filtered);

  $('student-panel-count').textContent = activeClass
    ? `Total ${students.length} siswa terdaftar`
    : 'Tambahkan atau pilih kelas terlebih dahulu';

  const tbody = $('students-tbody');
  tbody.innerHTML = '';

  if (!activeClass || filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="muted">${activeClass ? 'Belum ada data siswa yang cocok.' : 'Pilih kelas untuk melihat siswa.'}</td></tr>`;
    return;
  }

  filtered.forEach((std, idx) => {
    const isChecked = state.selectedStudentIds.has(std.id);
    const chkId = `chk_std_${std.id}`;
    const tr = document.createElement('tr');
    if (isChecked) tr.className = 'row-selected';
    tr.innerHTML = `
      <td class="col-check">
        <label class="checkbox-hit" for="${escapeHtml(chkId)}">
          <input
            type="checkbox"
            id="${escapeHtml(chkId)}"
            class="checkbox-custom student-row-check"
            data-check-student="${escapeHtml(std.id)}"
            aria-label="Pilih ${escapeHtml(std.nama_lengkap)}"
            ${isChecked ? 'checked' : ''}
          >
        </label>
      </td>
      <td>${idx + 1}</td>
      <td><code>${escapeHtml(std.nis || '-')}</code></td>
      <td><code>${escapeHtml(std.nisn || '-')}</code></td>
      <td><strong>${escapeHtml(std.nama_lengkap)}</strong></td>
      <td>
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary btn-sm" data-edit-student="${escapeHtml(std.id)}">Edit</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-del-student="${escapeHtml(std.id)}">Hapus</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function updateBulkStudentToolbar(allInClass, visibleList) {
  const selectAllEl = $('select-all-students');
  const delSelectedBtn = $('btn-delete-selected-students');

  const validSet = new Set(allInClass.map((s) => s.id));
  state.selectedStudentIds.forEach((id) => {
    if (!validSet.has(id)) state.selectedStudentIds.delete(id);
  });

  const selectedCount = state.selectedStudentIds.size;
  delSelectedBtn.hidden = selectedCount === 0;
  delSelectedBtn.textContent = `Hapus Terpilih (${selectedCount})`;

  if (!visibleList || visibleList.length === 0) {
    selectAllEl.checked = false;
    selectAllEl.indeterminate = false;
    selectAllEl.disabled = true;
    return;
  }

  selectAllEl.disabled = false;
  const visibleCheckedCount = visibleList.filter((s) => state.selectedStudentIds.has(s.id)).length;
  selectAllEl.checked = visibleCheckedCount === visibleList.length;
  selectAllEl.indeterminate = visibleCheckedCount > 0 && visibleCheckedCount < visibleList.length;
}

async function deleteStudentsBatchWithFallback(ids) {
  try {
    return await apiPost('deleteStudentsBatch', { ids });
  } catch (err) {
    // Fallback kompatibilitas jika deployment Code.gs lama belum diperbarui
    if (String(err.message || '').includes('tidak dikenali')) {
      let lastRes = null;
      for (const id of ids) {
        lastRes = await apiPost('deleteStudent', { id });
      }
      return lastRes;
    }
    throw err;
  }
}

function downloadExcelTemplate() {
  if (typeof XLSX === 'undefined') {
    showToast('Library SheetJS belum siap. Periksa koneksi internet.', 'error');
    return;
  }
  const wsData = [
    ['NIS', 'NISN', 'Nama Lengkap'],
    ['001234', '0081234567', 'Ahmad Fauzi'],
    ['001235', '0081234568', 'Siti Aminah']
  ];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  // Paksa seluruh sel NIS & NISN bertipe string ('s') dengan format teks '@'
  ['A2', 'B2', 'A3', 'B3'].forEach((ref) => {
    if (ws[ref]) {
      ws[ref].t = 's';
      ws[ref].z = '@';
    }
  });
  ws['!cols'] = [{ wch: 16 }, { wch: 18 }, { wch: 34 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template_Siswa');
  XLSX.writeFile(wb, 'Template_Import_Siswa_AdminKelas.xlsx');
}

async function handleExcelImport(file) {
  if (!file || !state.selectedClassId) return;
  if (typeof XLSX === 'undefined') {
    showToast('Library SheetJS belum termuat.', 'error');
    return;
  }

  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', raw: false });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '', raw: false });

    if (rows.length === 0) {
      showToast('File Excel/CSV kosong.', 'error');
      return;
    }

    const parsed = [];
    rows.forEach((row) => {
      const norm = {};
      Object.keys(row).forEach((k) => {
        norm[k.trim().toLowerCase().replace(/\s+/g, '_')] = String(row[k] ?? '').trim();
      });
      const nama = norm.nama_lengkap || norm.nama_siswa || norm.nama || '';
      const nis = norm.nis || norm.no_induk || '';
      const nisn = norm.nisn || '';
      if (nama) {
        parsed.push({ nis: String(nis), nisn: String(nisn), nama_lengkap: nama });
      }
    });

    if (parsed.length === 0) {
      showToast('Kolom "Nama Lengkap" tidak ditemukan pada file.', 'error');
      return;
    }

    const cls = state.classes.find((c) => c.id === state.selectedClassId);
    const ok = await confirmAction(
      'Konfirmasi Import Siswa',
      `Import ${parsed.length} siswa ke kelas "${cls?.nama_kelas || ''}"? Angka 0 di awal NIS & NISN akan dipertahankan.`
    );
    if (!ok) return;

    setLoading(true, `Mengimport ${parsed.length} siswa...`);
    const res = await apiPost('importStudents', {
      class_id: state.selectedClassId,
      students: parsed
    });
    applyServerData(res.data);
    showToast(`Berhasil mengimport ${res.result.imported} siswa.`, 'success');
  } catch (err) {
    showToast(err.message || 'Gagal membaca file Excel/CSV.', 'error');
  } finally {
    setLoading(false);
    $('excel-file-input').value = '';
  }
}

/* ==================== 3. INPUT ABSENSI HARIAN ==================== */

function renderAttendanceInput() {
  const classId = $('att-class-select').value;
  const tanggal = $('att-date-input').value;
  const tbody = $('att-input-tbody');
  tbody.innerHTML = '';

  const students = getStudentsByClass(classId);
  if (!classId || students.length === 0) {
    $('att-day-summary').textContent = 'Pilih kelas yang memiliki daftar siswa untuk mengisi absensi.';
    tbody.innerHTML = '<tr><td colspan="4" class="muted">Belum ada siswa pada kelas ini.</td></tr>';
    return;
  }

  const recordMap = {};
  state.attendance.forEach((a) => {
    if (a.class_id === classId && a.tanggal === tanggal) {
      recordMap[a.student_id] = a.status;
    }
  });

  const savedCount = Object.keys(recordMap).length;
  students.forEach((std, idx) => {
    const currentStatus = recordMap[std.id] || '';
    const tr = document.createElement('tr');
    const statuses = ['H', 'S', 'I', 'A'];
    const labels = { H: 'Hadir (H)', S: 'Sakit (S)', I: 'Izin (I)', A: 'Alpa (A)' };

    const radiosHtml = statuses.map((st) => {
      const inputId = `att_${std.id}_${st}`;
      const checked = currentStatus === st ? 'checked' : '';
      return `
        <span class="status-pill">
          <input type="radio" id="${escapeHtml(inputId)}" name="att_${escapeHtml(std.id)}" value="${st}" data-student-id="${escapeHtml(std.id)}" ${checked}>
          <label for="${escapeHtml(inputId)}" title="${labels[st]}">${st}</label>
        </span>
      `;
    }).join('');

    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td><code>${escapeHtml(std.nis || '-')}</code></td>
      <td><strong>${escapeHtml(std.nama_lengkap)}</strong></td>
      <td><div class="status-group" role="radiogroup" aria-label="Status kehadiran ${escapeHtml(std.nama_lengkap)}">${radiosHtml}</div></td>
    `;
    tbody.appendChild(tr);
  });

  updateAttendanceDaySummary(savedCount > 0);
}

function updateAttendanceDaySummary(isSavedInDb = false) {
  const counts = { H: 0, S: 0, I: 0, A: 0, unset: 0 };
  const classId = $('att-class-select').value;
  const students = getStudentsByClass(classId);

  students.forEach((std) => {
    const checked = document.querySelector(`input[name="att_${CSS.escape(std.id)}"]:checked`);
    if (checked && counts[checked.value] !== undefined) {
      counts[checked.value]++;
    } else {
      counts.unset++;
    }
  });

  const badgeStatus = isSavedInDb ? 'Tersimpan di Google Sheets' : 'Belum disimpan untuk tanggal ini';
  $('att-day-summary').innerHTML = `
    <span><strong>Status:</strong> ${escapeHtml(badgeStatus)}</span>
    <span><strong>Hadir:</strong> ${counts.H}</span>
    <span><strong>Sakit:</strong> ${counts.S}</span>
    <span><strong>Izin:</strong> ${counts.I}</span>
    <span><strong>Alpa:</strong> ${counts.A}</span>
    <span><strong>Belum dipilih:</strong> ${counts.unset}</span>
  `;
}

/* ==================== 4. REKAP ABSENSI ==================== */

function computeAttendanceRecap() {
  const classId = $('recap-att-class').value;
  const mode = $('recap-att-mode').value;
  const monthVal = $('recap-att-month').value;
  const taVal = $('recap-att-ta').value.trim() || state.settings.tahun_ajaran;
  const semVal = $('recap-att-sem').value;

  const students = getStudentsByClass(classId);
  const filteredAtt = state.attendance.filter((a) => {
    if (a.class_id !== classId) return false;
    if (mode === 'bulan') {
      return monthVal ? String(a.tanggal).startsWith(monthVal) : true;
    }
    if (mode === 'semester') {
      return a.tahun_ajaran === taVal && a.semester === semVal;
    }
    return a.tahun_ajaran === taVal;
  });

  const uniqueDates = new Set(filteredAtt.map((a) => a.tanggal));
  const perStudent = {};
  students.forEach((s) => {
    perStudent[s.id] = { H: 0, S: 0, I: 0, A: 0 };
  });

  filteredAtt.forEach((a) => {
    if (perStudent[a.student_id] && perStudent[a.student_id][a.status] !== undefined) {
      perStudent[a.student_id][a.status]++;
    }
  });

  const rows = students.map((s, i) => {
    const c = perStudent[s.id];
    const total = c.H + c.S + c.I + c.A;
    const pct = total > 0 ? round2((c.H / total) * 100) : 0;
    return {
      no: i + 1,
      nis: s.nis || '',
      nisn: s.nisn || '',
      nama_lengkap: s.nama_lengkap,
      H: c.H,
      S: c.S,
      I: c.I,
      A: c.A,
      total,
      pct
    };
  });

  let periodLabel = '';
  if (mode === 'bulan') periodLabel = `Bulan ${formatBulanIndo(monthVal)}`;
  else if (mode === 'semester') periodLabel = `Semester ${semVal} — TA ${taVal}`;
  else periodLabel = `Tahun Ajaran ${taVal}`;

  return { classId, rows, meetingCount: uniqueDates.size, periodLabel };
}

function renderAttendanceRecap() {
  const mode = $('recap-att-mode').value;
  $('wrap-recap-month').hidden = mode !== 'bulan';
  $('wrap-recap-ta').hidden = mode === 'bulan';
  $('wrap-recap-sem').hidden = mode !== 'semester';

  const { rows, meetingCount, periodLabel } = computeAttendanceRecap();
  $('recap-att-info').textContent = `Periode: ${periodLabel} • Tercatat ${meetingCount} hari pertemuan`;

  const tbody = $('recap-att-tbody');
  tbody.innerHTML = '';

  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="10" class="muted">Belum ada data siswa pada kelas ini.</td></tr>';
    return;
  }

  rows.forEach((r) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${r.no}</td>
      <td><code>${escapeHtml(r.nis || '-')}</code></td>
      <td><code>${escapeHtml(r.nisn || '-')}</code></td>
      <td><strong>${escapeHtml(r.nama_lengkap)}</strong></td>
      <td class="num">${r.H}</td>
      <td class="num">${r.S}</td>
      <td class="num">${r.I}</td>
      <td class="num">${r.A}</td>
      <td class="num">${r.total}</td>
      <td class="num"><strong>${r.pct.toFixed(1)}%</strong></td>
    `;
    tbody.appendChild(tr);
  });
}

/* ==================== 5. MODUL PENILAIAN (LH, UH<=10, PTS 1x, PAS 1x) ==================== */

function getScopedAssessments(classId, ta, sem, tipe) {
  return state.assessments
    .filter((a) =>
      a.class_id === classId &&
      a.tahun_ajaran === ta &&
      a.semester === sem &&
      a.tipe === tipe
    )
    .sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.created_at.localeCompare(b.created_at));
}

function renderGradesWorkspace() {
  const classId = $('grd-class-select').value;
  const ta = $('grd-ta-input').value.trim() || state.settings.tahun_ajaran;
  const sem = $('grd-sem-select').value;
  const tipe = state.activeGradeType;

  document.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.gtype === tipe);
  });

  const sessions = getScopedAssessments(classId, ta, sem, tipe);
  const isSingleType = tipe === 'PTS' || tipe === 'PAS';
  const workspace = document.querySelector('.grade-workspace');
  workspace.classList.toggle('single-mode', isSingleType);
  $('session-list-pane').hidden = isSingleType;

  // Peringatan batas maksimal 10 kali untuk UH
  const uhCount = getScopedAssessments(classId, ta, sem, 'UH').length;
  $('uh-limit-banner').hidden = !(tipe === 'UH' && uhCount >= 10);

  if (!isSingleType) {
    $('session-pane-title').textContent = tipe === 'UH'
      ? `Sesi UH (${sessions.length}/10)`
      : `Sesi LH (${sessions.length})`;
    $('btn-add-session').disabled = !classId;

    const listEl = $('assessment-session-list');
    listEl.innerHTML = '';

    if (sessions.length === 0) {
      listEl.innerHTML = `<li class="empty-box">Belum ada sesi ${escapeHtml(tipe)} pada semester ini.</li>`;
      state.selectedAssessmentId = '';
    } else {
      if (!sessions.some((s) => s.id === state.selectedAssessmentId)) {
        state.selectedAssessmentId = sessions[0].id;
      }
      sessions.forEach((sess, i) => {
        const li = document.createElement('li');
        li.className = `session-item ${sess.id === state.selectedAssessmentId ? 'active' : ''}`;
        li.innerHTML = `
          <button type="button" class="session-select-btn" data-select-ass="${escapeHtml(sess.id)}">
            <strong>${escapeHtml(tipe)} ${i + 1} — ${escapeHtml(sess.tanggal)}</strong>
            <small>${escapeHtml(sess.deskripsi || 'Tanpa deskripsi')}</small>
          </button>
        `;
        listEl.appendChild(li);
      });
    }
  } else {
    state.selectedAssessmentId = sessions[0]?.id || '';
  }

  renderScoreEditor(classId, ta, sem, tipe, sessions);
}

function renderScoreEditor(classId, ta, sem, tipe, sessions) {
  const students = getStudentsByClass(classId);
  const isSingleType = tipe === 'PTS' || tipe === 'PAS';
  const activeSession = sessions.find((s) => s.id === state.selectedAssessmentId) || null;

  if (!classId || (!isSingleType && !activeSession)) {
    $('score-editor-empty').hidden = false;
    $('score-editor-form').hidden = true;
    $('score-editor-empty').textContent = !classId
      ? 'Buat atau pilih kelas terlebih dahulu.'
      : `Pilih sesi ${tipe} atau klik "+ Sesi Baru" untuk mulai mengisi nilai.`;
    return;
  }

  $('score-editor-empty').hidden = true;
  $('score-editor-form').hidden = false;

  const titleLabel = tipe === 'PTS'
    ? 'PTS / PSTS (1x Per Semester)'
    : tipe === 'PAS'
      ? 'PAS / PSAS (1x Per Semester)'
      : `${activeSession.judul || tipe} (${activeSession.tanggal})`;

  $('score-editor-heading').textContent = `Input Nilai — ${titleLabel}`;
  $('ass-date-input').value = activeSession ? activeSession.tanggal : todayISO();
  $('ass-desc-input').value = activeSession ? (activeSession.deskripsi || '') : '';
  $('btn-delete-session').hidden = !activeSession;

  const gradeMap = {};
  if (activeSession) {
    state.grades.forEach((g) => {
      if (g.assessment_id === activeSession.id) {
        gradeMap[g.student_id] = g.nilai;
      }
    });
  }

  const tbody = $('score-editor-tbody');
  tbody.innerHTML = '';

  if (students.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted">Belum ada siswa pada kelas ini.</td></tr>';
    return;
  }

  students.forEach((std, idx) => {
    const val = gradeMap[std.id] ?? '';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td><code>${escapeHtml(std.nis || '-')}</code></td>
      <td><label for="score_${escapeHtml(std.id)}"><strong>${escapeHtml(std.nama_lengkap)}</strong></label></td>
      <td>
        <input
          type="number"
          id="score_${escapeHtml(std.id)}"
          class="score-input"
          data-grade-student="${escapeHtml(std.id)}"
          min="0"
          max="100"
          step="0.01"
          placeholder="-"
          value="${escapeHtml(val)}"
        >
      </td>
    `;
    tbody.appendChild(tr);
  });
}

/* ==================== 6. REKAP NILAI RAPOR & KKM ==================== */

function computeRaporRecap() {
  const classId = $('rapor-class-select').value;
  const ta = $('rapor-ta-input').value.trim() || state.settings.tahun_ajaran;
  const sem = $('rapor-sem-select').value;
  const s = state.settings;

  const bLh = Number(s.bobot_lh || 0);
  const bUh = Number(s.bobot_uh || 0);
  const bPts = Number(s.bobot_pts || 0);
  const bPas = Number(s.bobot_pas || 0);
  const kkm = Number(s.kkm || 75);

  const lhIds = new Set(getScopedAssessments(classId, ta, sem, 'LH').map((a) => a.id));
  const uhIds = new Set(getScopedAssessments(classId, ta, sem, 'UH').map((a) => a.id));
  const ptsId = getScopedAssessments(classId, ta, sem, 'PTS')[0]?.id || '';
  const pasId = getScopedAssessments(classId, ta, sem, 'PAS')[0]?.id || '';

  const students = getStudentsByClass(classId);
  const rows = students.map((std, idx) => {
    const lhVals = [];
    const uhVals = [];
    let ptsVal = 0;
    let pasVal = 0;

    state.grades.forEach((g) => {
      if (g.student_id !== std.id || g.nilai === '') return;
      const num = Number(g.nilai);
      if (Number.isNaN(num)) return;
      if (lhIds.has(g.assessment_id)) lhVals.push(num);
      else if (uhIds.has(g.assessment_id)) uhVals.push(num);
      else if (ptsId && g.assessment_id === ptsId) ptsVal = num;
      else if (pasId && g.assessment_id === pasId) pasVal = num;
    });

    const rataLh = lhVals.length > 0 ? round2(lhVals.reduce((a, b) => a + b, 0) / lhVals.length) : 0;
    const rataUh = uhVals.length > 0 ? round2(uhVals.reduce((a, b) => a + b, 0) / uhVals.length) : 0;

    const nilaiAkhir = round2(
      (rataLh * (bLh / 100)) +
      (rataUh * (bUh / 100)) +
      (ptsVal * (bPts / 100)) +
      (pasVal * (bPas / 100))
    );
    const tuntas = nilaiAkhir >= kkm;

    return {
      no: idx + 1,
      nis: std.nis || '',
      nisn: std.nisn || '',
      nama_lengkap: std.nama_lengkap,
      rataLh,
      rataUh,
      ptsVal: round2(ptsVal),
      pasVal: round2(pasVal),
      nilaiAkhir,
      tuntas
    };
  });

  return {
    classId,
    ta,
    sem,
    bLh,
    bUh,
    bPts,
    bPas,
    kkm,
    lhCount: lhIds.size,
    uhCount: uhIds.size,
    rows
  };
}

function renderRaporRecap() {
  const recap = computeRaporRecap();
  const weightSum = round2(recap.bLh + recap.bUh + recap.bPts + recap.bPas);

  $('rapor-formula-strip').innerHTML = `
    <span><strong>Bobot:</strong> LH ${recap.bLh}% (${recap.lhCount} sesi) + UH ${recap.bUh}% (${recap.uhCount} sesi) + PTS ${recap.bPts}% + PAS ${recap.bPas}% = <strong>${weightSum}%</strong></span>
    <span><strong>KKM:</strong> ${recap.kkm}</span>
  `;

  const tuntasCount = recap.rows.filter((r) => r.tuntas).length;
  const belumCount = recap.rows.length - tuntasCount;
  const avgClass = recap.rows.length > 0
    ? round2(recap.rows.reduce((sum, r) => sum + r.nilaiAkhir, 0) / recap.rows.length)
    : 0;

  $('rapor-stats-info').textContent =
    `Rata-rata Kelas: ${avgClass.toFixed(2)} • Tuntas: ${tuntasCount} siswa • Belum Tuntas: ${belumCount} siswa`;

  const tbody = $('rapor-tbody');
  tbody.innerHTML = '';

  if (recap.rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="10" class="muted">Belum ada data siswa pada kelas ini.</td></tr>';
    return;
  }

  recap.rows.forEach((r) => {
    const badgeHtml = r.tuntas
      ? '<span class="badge badge-ok">✓ Tuntas</span>'
      : '<span class="badge badge-fail">! Belum Tuntas</span>';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${r.no}</td>
      <td><code>${escapeHtml(r.nis || '-')}</code></td>
      <td><code>${escapeHtml(r.nisn || '-')}</code></td>
      <td><strong>${escapeHtml(r.nama_lengkap)}</strong></td>
      <td class="num">${formatNum(r.rataLh)}</td>
      <td class="num">${formatNum(r.rataUh)}</td>
      <td class="num">${formatNum(r.ptsVal)}</td>
      <td class="num">${formatNum(r.pasVal)}</td>
      <td class="num"><strong>${formatNum(r.nilaiAkhir)}</strong></td>
      <td>${badgeHtml}</td>
    `;
    tbody.appendChild(tr);
  });
}

/* ==================== 7. CETAK PDF (A4/F4) & EKSPOR EXCEL (.XLSX) ==================== */

function applyPrintPaperSize(code) {
  const sizes = {
    'a4-p': '210mm 297mm',
    'a4-l': '297mm 210mm',
    'f4-p': '215mm 330mm',
    'f4-l': '330mm 215mm'
  };
  const dim = sizes[code] || sizes['a4-p'];
  $('print-page-style').textContent = `@page { size: ${dim}; margin: 12mm 15mm; }`;
}

function buildPrintDocumentHtml({ title, metaLeft, metaRight, tableHeaders, tableRowsHtml }) {
  const s = state.settings;
  const kota = s.kota_ttd || '................';
  const tglCetak = formatTanggalIndo(todayISO());

  const metaCount = Math.max(metaLeft.length, metaRight.length);
  let metaRows = '';
  for (let i = 0; i < metaCount; i++) {
    const l = metaLeft[i] || ['', ''];
    const r = metaRight[i] || ['', ''];
    metaRows += `
      <tr>
        <td style="width:18%">${escapeHtml(l[0])}</td>
        <td style="width:32%">${l[0] ? ': <strong>' + escapeHtml(l[1]) + '</strong>' : ''}</td>
        <td style="width:18%">${escapeHtml(r[0])}</td>
        <td style="width:32%">${r[0] ? ': <strong>' + escapeHtml(r[1]) + '</strong>' : ''}</td>
      </tr>
    `;
  }

  return `
    <div class="print-kop">
      <div class="kop-pemda">${escapeHtml(s.pemda || 'PEMERINTAH DAERAH')}</div>
      <div class="kop-sekolah">${escapeHtml(s.sekolah || 'NAMA SEKOLAH')}</div>
    </div>
    <div class="print-title">${escapeHtml(title)}</div>
    <table class="print-meta"><tbody>${metaRows}</tbody></table>
    <table class="print-table">
      <thead><tr>${tableHeaders.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
      <tbody>${tableRowsHtml}</tbody>
    </table>
    <div class="print-signatures">
      <div class="sig-box">
        <div>Mengetahui,</div>
        <div>Kepala Sekolah</div>
        <div class="sig-space"></div>
        <div class="sig-name">${escapeHtml(s.kepsek_nama || '....................................')}</div>
        <div>NIP. ${escapeHtml(s.kepsek_nip || '-')}</div>
      </div>
      <div class="sig-box">
        <div>${escapeHtml(kota)}, ${escapeHtml(tglCetak)}</div>
        <div>Guru Mata Pelajaran</div>
        <div class="sig-space"></div>
        <div class="sig-name">${escapeHtml(s.guru_nama || '....................................')}</div>
        <div>NIP. ${escapeHtml(s.guru_nip || '-')}</div>
      </div>
    </div>
  `;
}

function printAttendanceReport() {
  const { classId, rows, periodLabel } = computeAttendanceRecap();
  const cls = state.classes.find((c) => c.id === classId);
  if (!cls || rows.length === 0) {
    showToast('Tidak ada data rekap absensi untuk dicetak.', 'error');
    return;
  }

  const s = state.settings;
  applyPrintPaperSize($('att-paper-size').value);
  const rowsHtml = rows.map((r) => `
    <tr>
      <td style="text-align:center">${r.no}</td>
      <td>${escapeHtml(r.nis)}</td>
      <td>${escapeHtml(r.nisn)}</td>
      <td>${escapeHtml(r.nama_lengkap)}</td>
      <td style="text-align:right">${r.H}</td>
      <td style="text-align:right">${r.S}</td>
      <td style="text-align:right">${r.I}</td>
      <td style="text-align:right">${r.A}</td>
      <td style="text-align:right">${r.total}</td>
      <td style="text-align:right">${r.pct.toFixed(1)}%</td>
    </tr>
  `).join('');

  $('print-area').innerHTML = buildPrintDocumentHtml({
    title: 'REKAPITULASI KEHADIRAN SISWA',
    metaLeft: [
      ['Mata Pelajaran', s.mapel || '-'],
      ['Kelas', cls.nama_kelas]
    ],
    metaRight: [
      ['Tahun Ajaran', `${s.tahun_ajaran} (${s.semester})`],
      ['Periode Filter', periodLabel]
    ],
    tableHeaders: ['No', 'NIS', 'NISN', 'Nama Lengkap', 'H', 'S', 'I', 'A', 'Total', '% Hadir'],
    tableRowsHtml: rowsHtml
  });
  window.print();
}

function printRaporReport() {
  const recap = computeRaporRecap();
  const cls = state.classes.find((c) => c.id === recap.classId);
  if (!cls || recap.rows.length === 0) {
    showToast('Tidak ada data rekap nilai rapor untuk dicetak.', 'error');
    return;
  }

  const s = state.settings;
  applyPrintPaperSize($('rapor-paper-size').value);
  const rowsHtml = recap.rows.map((r) => `
    <tr>
      <td style="text-align:center">${r.no}</td>
      <td>${escapeHtml(r.nis)}</td>
      <td>${escapeHtml(r.nisn)}</td>
      <td>${escapeHtml(r.nama_lengkap)}</td>
      <td style="text-align:right">${formatNum(r.rataLh)}</td>
      <td style="text-align:right">${formatNum(r.rataUh)}</td>
      <td style="text-align:right">${formatNum(r.ptsVal)}</td>
      <td style="text-align:right">${formatNum(r.pasVal)}</td>
      <td style="text-align:right"><strong>${formatNum(r.nilaiAkhir)}</strong></td>
      <td style="text-align:center">${r.tuntas ? 'Tuntas' : 'Belum Tuntas'}</td>
    </tr>
  `).join('');

  $('print-area').innerHTML = buildPrintDocumentHtml({
    title: 'DAFTAR REKAPITULASI NILAI RAPOR SISWA',
    metaLeft: [
      ['Mata Pelajaran', s.mapel || '-'],
      ['Kelas', cls.nama_kelas],
      ['KKM', String(recap.kkm)]
    ],
    metaRight: [
      ['Tahun Ajaran', recap.ta],
      ['Semester', recap.sem],
      ['Bobot Penilaian', `LH ${recap.bLh}% | UH ${recap.bUh}% | PTS ${recap.bPts}% | PAS ${recap.bPas}%`]
    ],
    tableHeaders: ['No', 'NIS', 'NISN', 'Nama Lengkap', 'Rata LH', 'Rata UH', 'PTS', 'PAS', 'Nilai Akhir', 'Ketuntasan'],
    tableRowsHtml: rowsHtml
  });
  window.print();
}

function exportReportToXlsx({
  filename,
  sheetName,
  title,
  metaLine,
  headers,
  dataRows,
  textCols = ['B', 'C'],
  colWidths = null
}) {
  if (typeof XLSX === 'undefined') {
    showToast('Library SheetJS belum siap.', 'error');
    return;
  }
  const s = state.settings;
  const kota = s.kota_ttd || '................';
  const tglCetak = formatTanggalIndo(todayISO());
  const rightCol = Math.max(headers.length - 3, Math.min(headers.length - 1, 2));

  const aoa = [
    [(s.pemda || 'PEMERINTAH DAERAH').toUpperCase()],
    [(s.sekolah || 'NAMA SEKOLAH').toUpperCase()],
    [title],
    [metaLine],
    [],
    headers,
    ...dataRows,
    [],
    []
  ];

  const sigStart = aoa.length;
  const makeSigRow = (leftText, rightText) => {
    const arr = new Array(headers.length).fill('');
    arr[1] = leftText;
    arr[rightCol] = rightText;
    return arr;
  };

  aoa.push(
    makeSigRow('Mengetahui,', `${kota}, ${tglCetak}`),
    makeSigRow('Kepala Sekolah', 'Guru Mata Pelajaran'),
    [],
    [],
    [],
    makeSigRow(s.kepsek_nama || '............................', s.guru_nama || '............................'),
    makeSigRow(`NIP. ${s.kepsek_nip || '-'}`, `NIP. ${s.guru_nip || '-'}`)
  );

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const lastColIdx = headers.length - 1;
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastColIdx } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastColIdx } },
    { s: { r: 2, c: 0 }, e: { r: 2, c: lastColIdx } },
    { s: { r: 3, c: 0 }, e: { r: 3, c: lastColIdx } }
  ];

  // Pastikan kolom teks khusus (seperti NIS/NISN atau Tanggal) serta baris NIP tetap bertipe string 's'
  for (let i = 0; i < dataRows.length; i++) {
    const rowIdx = 6 + i;
    textCols.forEach((colLetter) => {
      const ref = `${colLetter}${rowIdx + 1}`;
      if (ws[ref]) {
        ws[ref].t = 's';
        ws[ref].z = '@';
      }
    });
  }
  const nipRowRef1 = `B${sigStart + 7}`;
  const nipRowRef2 = `${XLSX.utils.encode_col(rightCol)}${sigStart + 7}`;
  [nipRowRef1, nipRowRef2].forEach((ref) => {
    if (ws[ref]) {
      ws[ref].t = 's';
      ws[ref].z = '@';
    }
  });

  ws['!cols'] = colWidths || [
    { wch: 5 }, { wch: 15 }, { wch: 16 }, { wch: 32 },
    ...headers.slice(4).map(() => ({ wch: 13 }))
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}

/* ==================== 7B. JURNAL PEMBELAJARAN (PER KELAS) ==================== */

function getFilteredJournals() {
  const classId = $('jrn-class-select').value;
  const ta = $('jrn-ta-input').value.trim();
  const sem = $('jrn-sem-select').value;
  const query = $('jrn-search').value.trim().toLowerCase();

  const rows = state.journals
    .filter((j) => {
      if (j.class_id !== classId) return false;
      if (ta && j.tahun_ajaran && j.tahun_ajaran !== ta) return false;
      if (sem && sem !== 'ALL' && j.semester && j.semester !== sem) return false;
      if (query) {
        const hay = `${j.tanggal} ${j.materi} ${j.keterangan}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => a.tanggal.localeCompare(b.tanggal) || String(a.created_at || '').localeCompare(String(b.created_at || '')));

  return { classId, ta: ta || state.settings.tahun_ajaran, sem, rows };
}

function renderJournals() {
  const { classId, ta, sem, rows } = getFilteredJournals();
  const cls = state.classes.find((c) => c.id === classId);
  $('btn-add-journal').disabled = !cls;

  const semLabel = sem === 'ALL' ? 'Semua Semester' : `Semester ${sem}`;
  $('jrn-stats-info').textContent = cls
    ? `Kelas ${cls.nama_kelas} • TA ${ta} (${semLabel}) • ${rows.length} catatan jurnal`
    : 'Buat atau pilih kelas terlebih dahulu.';

  const tbody = $('journals-tbody');
  tbody.innerHTML = '';

  if (!cls || rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="muted">${cls ? 'Belum ada catatan jurnal pembelajaran untuk kelas dan filter ini.' : 'Pilih kelas untuk melihat jurnal pembelajaran.'}</td></tr>`;
    return;
  }

  rows.forEach((j, idx) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td style="white-space:nowrap"><strong>${escapeHtml(formatTanggalIndo(j.tanggal))}</strong><div class="hint">${escapeHtml(j.tanggal)}</div></td>
      <td><div class="journal-text">${escapeHtml(j.materi)}</div></td>
      <td><div class="journal-text muted">${escapeHtml(j.keterangan || '-')}</div></td>
      <td>
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary btn-sm" data-edit-journal="${escapeHtml(j.id)}">Edit</button>
          <button type="button" class="btn btn-danger-outline btn-sm" data-del-journal="${escapeHtml(j.id)}">Hapus</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function printJournalReport() {
  const { classId, ta, sem, rows } = getFilteredJournals();
  const cls = state.classes.find((c) => c.id === classId);
  if (!cls || rows.length === 0) {
    showToast('Tidak ada catatan jurnal untuk dicetak.', 'error');
    return;
  }

  const s = state.settings;
  applyPrintPaperSize($('jrn-paper-size').value);
  const rowsHtml = rows.map((j, idx) => `
    <tr>
      <td style="text-align:center;width:5%">${idx + 1}</td>
      <td style="white-space:nowrap;width:19%">${escapeHtml(formatTanggalIndo(j.tanggal))}</td>
      <td style="white-space:pre-wrap;width:44%">${escapeHtml(j.materi)}</td>
      <td style="white-space:pre-wrap;width:32%">${escapeHtml(j.keterangan || '-')}</td>
    </tr>
  `).join('');

  $('print-area').innerHTML = buildPrintDocumentHtml({
    title: 'JURNAL PEMBELAJARAN GURU',
    metaLeft: [
      ['Mata Pelajaran', s.mapel || '-'],
      ['Kelas', cls.nama_kelas]
    ],
    metaRight: [
      ['Tahun Ajaran', ta],
      ['Semester', sem === 'ALL' ? 'Ganjil & Genap' : sem]
    ],
    tableHeaders: ['No', 'Tanggal', 'Materi / Deskripsi Pembelajaran', 'Keterangan Lainnya'],
    tableRowsHtml: rowsHtml
  });
  window.print();
}

function exportJournalXlsx() {
  const { classId, ta, sem, rows } = getFilteredJournals();
  const cls = state.classes.find((c) => c.id === classId);
  if (!cls || rows.length === 0) {
    showToast('Tidak ada catatan jurnal untuk diekspor.', 'error');
    return;
  }

  const s = state.settings;
  const semLabel = sem === 'ALL' ? 'Semua_Semester' : sem;
  exportReportToXlsx({
    filename: `Jurnal_Pembelajaran_${cls.nama_kelas.replace(/\s+/g, '_')}_${semLabel}.xlsx`,
    sheetName: 'Jurnal_Pembelajaran',
    title: 'JURNAL PEMBELAJARAN GURU',
    metaLine: `Mapel: ${s.mapel || '-'} | Kelas: ${cls.nama_kelas} | TA: ${ta} (${sem === 'ALL' ? 'Ganjil & Genap' : sem})`,
    headers: ['No', 'Tanggal', 'Materi / Deskripsi Pembelajaran', 'Keterangan Lainnya'],
    dataRows: rows.map((j, idx) => [
      idx + 1,
      formatTanggalIndo(j.tanggal),
      j.materi,
      j.keterangan || '-'
    ]),
    textCols: ['B'],
    colWidths: [{ wch: 6 }, { wch: 22 }, { wch: 48 }, { wch: 38 }]
  });
}

function exportAttendanceXlsx() {
  const { classId, rows, periodLabel } = computeAttendanceRecap();
  const cls = state.classes.find((c) => c.id === classId);
  if (!cls || rows.length === 0) {
    showToast('Tidak ada data rekap absensi untuk diekspor.', 'error');
    return;
  }
  const s = state.settings;
  exportReportToXlsx({
    filename: `Rekap_Absensi_${cls.nama_kelas.replace(/\s+/g, '_')}.xlsx`,
    sheetName: 'Rekap_Absensi',
    title: 'REKAPITULASI KEHADIRAN SISWA',
    metaLine: `Mapel: ${s.mapel || '-'} | Kelas: ${cls.nama_kelas} | ${periodLabel}`,
    headers: ['No', 'NIS', 'NISN', 'Nama Lengkap', 'H', 'S', 'I', 'A', 'Total Hari', '% Hadir'],
    dataRows: rows.map((r) => [
      r.no, String(r.nis), String(r.nisn), r.nama_lengkap,
      r.H, r.S, r.I, r.A, r.total, `${r.pct.toFixed(1)}%`
    ])
  });
}

function exportRaporXlsx() {
  const recap = computeRaporRecap();
  const cls = state.classes.find((c) => c.id === recap.classId);
  if (!cls || recap.rows.length === 0) {
    showToast('Tidak ada data rekap nilai rapor untuk diekspor.', 'error');
    return;
  }
  const s = state.settings;
  exportReportToXlsx({
    filename: `Rekap_Nilai_Rapor_${cls.nama_kelas.replace(/\s+/g, '_')}_${recap.sem}.xlsx`,
    sheetName: 'Rekap_Rapor',
    title: 'DAFTAR REKAPITULASI NILAI RAPOR SISWA',
    metaLine: `Mapel: ${s.mapel || '-'} | Kelas: ${cls.nama_kelas} | TA: ${recap.ta} (${recap.sem}) | KKM: ${recap.kkm}`,
    headers: ['No', 'NIS', 'NISN', 'Nama Lengkap', 'Rata LH', 'Rata UH', 'PTS', 'PAS', 'Nilai Akhir', 'Ketuntasan'],
    dataRows: recap.rows.map((r) => [
      r.no, String(r.nis), String(r.nisn), r.nama_lengkap,
      r.rataLh, r.rataUh, r.ptsVal, r.pasVal, r.nilaiAkhir,
      r.tuntas ? 'Tuntas' : 'Belum Tuntas'
    ])
  });
}

/* ==================== EVENT BINDINGS & INIT ==================== */

function setupLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const isOutside = (e, dlg) => {
    const r = dlg.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  document.querySelectorAll('dialog[closedby="any"]').forEach((dlg) => {
    let downOutside = false;
    dlg.addEventListener('pointerdown', (e) => { downOutside = isOutside(e, dlg); });
    dlg.addEventListener('pointerup', (e) => { if (downOutside && isOutside(e, dlg)) dlg.close(); });
  });
}

function bindEvents() {
  // Dialog close buttons
  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => $(btn.dataset.closeDialog).close());
  });

  // Toggle unmask PIN
  $('btn-toggle-pin').addEventListener('click', (e) => {
    const input = $('login-pin');
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    e.currentTarget.setAttribute('aria-pressed', String(!showing));
    e.currentTarget.textContent = showing ? 'Lihat' : 'Sembunyi';
  });

  // Tes Koneksi doGet
  $('btn-test-api').addEventListener('click', async () => {
    const url = getCleanGasUrl($('gas-url-input').value);
    if (!url) {
      $('api-test-status').textContent = 'Masukkan URL terlebih dahulu.';
      return;
    }
    state.gasUrl = url;
    $('api-test-status').textContent = 'Menguji koneksi...';
    try {
      const res = await apiGet('ping');
      localStorage.setItem(STORAGE_KEYS.GAS_URL, url);
      $('api-test-status').textContent = `Terhubung (${res.app})`;
      showToast('Koneksi ke Google Apps Script berhasil!', 'success');
    } catch (err) {
      $('api-test-status').textContent = 'Gagal terhubung.';
      showToast(err.message, 'error');
    }
  });

  // Login Form
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = getCleanGasUrl($('gas-url-input').value);
    const pin = $('login-pin').value;
    if (!url) {
      $('api-url-details').open = true;
      $('gas-url-input').focus();
      showToast('URL Web App Google Apps Script wajib diisi.', 'error');
      return;
    }
    if (!pin) {
      $('login-pin').focus();
      showToast('Masukkan PIN akses.', 'error');
      return;
    }

    state.gasUrl = url;
    setLoading(true, 'Memverifikasi PIN & memuat database...');
    try {
      const res = await apiPost('login', { pin });
      state.token = res.token;
      localStorage.setItem(STORAGE_KEYS.GAS_URL, url);
      localStorage.setItem(STORAGE_KEYS.TOKEN, res.token);
      $('login-pin').value = '';
      showAppView();
      applyServerData(res.data);
      showToast('Berhasil masuk & data tersinkronisasi.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // Sinkronkan ulang (doGet loadAll) & Logout
  $('btn-sync').addEventListener('click', async () => {
    setLoading(true, 'Mengambil data terbaru dari Google Sheets...');
    try {
      const res = await apiGet('loadAll');
      applyServerData(res.data);
      showToast('Data berhasil disinkronkan.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  $('btn-logout').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem(STORAGE_KEYS.CACHE_DATA);
    state.token = '';
    state.filtersInitialized = false;
    state.selectedClassId = '';
    state.selectedStudentIds.clear();
    state.selectedAssessmentId = '';
    showLoginView();
    showToast('Anda telah keluar.', 'info');
  });

  // Navigasi Menu Utama
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.tab;
      document.querySelectorAll('.nav-btn').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('active', active);
        if (active) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.hidden = panel.id !== targetId;
      });
    });
  });

  // Live validasi bobot 100%
  ['set-bobot-lh', 'set-bobot-uh', 'set-bobot-pts', 'set-bobot-pas'].forEach((id) => {
    $(id).addEventListener('input', updateWeightBadge);
  });

  // Simpan Pengaturan Identitas & Bobot
  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const total = getWeightTotal();
    if (total !== 100) {
      showToast(`Total bobot persentase harus tepat 100% (saat ini ${total}%).`, 'error');
      $('set-bobot-lh').focus();
      return;
    }

    const payload = {
      pemda: $('set-pemda').value.trim(),
      sekolah: $('set-sekolah').value.trim(),
      mapel: $('set-mapel').value.trim(),
      kota_ttd: $('set-kota').value.trim(),
      tahun_ajaran: $('set-ta').value.trim(),
      semester: $('set-semester').value,
      kepsek_nama: $('set-kepsek-nama').value.trim(),
      kepsek_nip: $('set-kepsek-nip').value.trim(),
      guru_nama: $('set-guru-nama').value.trim(),
      guru_nip: $('set-guru-nip').value.trim(),
      bobot_lh: $('set-bobot-lh').value,
      bobot_uh: $('set-bobot-uh').value,
      bobot_pts: $('set-bobot-pts').value,
      bobot_pas: $('set-bobot-pas').value,
      kkm: $('set-kkm').value
    };

    setLoading(true, 'Menyimpan pengaturan identitas & bobot...');
    try {
      const res = await apiPost('saveSettings', { settings: payload });
      $('recap-att-ta').value = payload.tahun_ajaran;
      $('recap-att-sem').value = payload.semester;
      $('grd-ta-input').value = payload.tahun_ajaran;
      $('grd-sem-select').value = payload.semester;
      $('rapor-ta-input').value = payload.tahun_ajaran;
      $('rapor-sem-select').value = payload.semester;
      $('jrn-ta-input').value = payload.tahun_ajaran;
      $('jrn-sem-select').value = payload.semester;
      applyServerData(res.data);
      showToast('Pengaturan identitas & bobot berhasil disimpan.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // Ubah PIN
  $('pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const oldPin = $('old-pin').value;
    const newPin = $('new-pin').value.trim();
    if (newPin.length < 4) {
      showToast('PIN baru minimal 4 karakter.', 'error');
      return;
    }
    setLoading(true, 'Memperbarui PIN akses...');
    try {
      const res = await apiPost('changePin', { oldPin, newPin });
      state.token = res.result.token;
      localStorage.setItem(STORAGE_KEYS.TOKEN, state.token);
      $('pin-form').reset();
      showToast('PIN akses berhasil diperbarui.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // CRUD Kelas
  $('btn-add-class').addEventListener('click', () => {
    $('dlg-class-title').textContent = 'Tambah Kelas';
    $('cls-id').value = '';
    $('cls-name').value = '';
    $('cls-desc').value = '';
    $('dialog-class').showModal();
  });

  $('class-list').addEventListener('click', async (e) => {
    const selBtn = e.target.closest('[data-select-class]');
    if (selBtn) {
      state.selectedClassId = selBtn.dataset.selectClass;
      state.selectedStudentIds.clear();
      renderAll();
      return;
    }
    const editBtn = e.target.closest('[data-edit-class]');
    if (editBtn) {
      const cls = state.classes.find((c) => c.id === editBtn.dataset.editClass);
      if (!cls) return;
      $('dlg-class-title').textContent = 'Edit Kelas';
      $('cls-id').value = cls.id;
      $('cls-name').value = cls.nama_kelas;
      $('cls-desc').value = cls.keterangan || '';
      $('dialog-class').showModal();
      return;
    }
    const delBtn = e.target.closest('[data-del-class]');
    if (delBtn) {
      const cls = state.classes.find((c) => c.id === delBtn.dataset.delClass);
      if (!cls) return;
      const ok = await confirmAction(
        'Hapus Kelas',
        `Hapus kelas "${cls.nama_kelas}" beserta seluruh siswa, absensi, dan nilai di dalamnya?`
      );
      if (!ok) return;
      setLoading(true, 'Menghapus kelas...');
      try {
        const res = await apiPost('deleteClass', { id: cls.id });
        applyServerData(res.data);
        showToast(`Kelas ${cls.nama_kelas} berhasil dihapus.`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoading(false);
      }
    }
  });

  $('form-class').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      id: $('cls-id').value,
      nama_kelas: $('cls-name').value.trim(),
      keterangan: $('cls-desc').value.trim()
    };
    if (!payload.nama_kelas) return;
    $('dialog-class').close();
    setLoading(true, 'Menyimpan data kelas...');
    try {
      const res = await apiPost('saveClass', { payload });
      applyServerData(res.data);
      showToast('Data kelas berhasil disimpan.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // CRUD Siswa & Excel
  $('student-search').addEventListener('input', renderClassesAndStudents);
  $('btn-download-template').addEventListener('click', downloadExcelTemplate);
  $('excel-file-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleExcelImport(file);
  });

  $('btn-add-student').addEventListener('click', () => {
    if (!state.selectedClassId) return;
    $('dlg-student-title').textContent = 'Tambah Siswa';
    $('std-id').value = '';
    $('std-nis').value = '';
    $('std-nisn').value = '';
    $('std-name').value = '';
    $('dialog-student').showModal();
  });

  $('students-tbody').addEventListener('change', (e) => {
    const chk = e.target.closest('[data-check-student]');
    if (!chk) return;
    const sid = chk.dataset.checkStudent;
    if (chk.checked) state.selectedStudentIds.add(sid);
    else state.selectedStudentIds.delete(sid);
    const tr = chk.closest('tr');
    if (tr) tr.classList.toggle('row-selected', chk.checked);

    const students = state.selectedClassId ? getStudentsByClass(state.selectedClassId) : [];
    const query = $('student-search').value.trim().toLowerCase();
    const filtered = students.filter((s) =>
      !query ||
      s.nama_lengkap.toLowerCase().includes(query) ||
      String(s.nis).toLowerCase().includes(query) ||
      String(s.nisn).toLowerCase().includes(query)
    );
    updateBulkStudentToolbar(students, filtered);
  });

  $('select-all-students').addEventListener('change', (e) => {
    if (!state.selectedClassId) return;
    const shouldCheck = e.target.checked;
    const students = getStudentsByClass(state.selectedClassId);
    const query = $('student-search').value.trim().toLowerCase();
    const filtered = students.filter((s) =>
      !query ||
      s.nama_lengkap.toLowerCase().includes(query) ||
      String(s.nis).toLowerCase().includes(query) ||
      String(s.nisn).toLowerCase().includes(query)
    );
    filtered.forEach((s) => {
      if (shouldCheck) state.selectedStudentIds.add(s.id);
      else state.selectedStudentIds.delete(s.id);
    });
    renderClassesAndStudents();
  });

  $('btn-delete-selected-students').addEventListener('click', async () => {
    const ids = [...state.selectedStudentIds];
    if (ids.length === 0) return;
    const cls = state.classes.find((c) => c.id === state.selectedClassId);
    const ok = await confirmAction(
      'Hapus Siswa Terpilih',
      `Hapus ${ids.length} siswa terpilih dari kelas "${cls?.nama_kelas || ''}" beserta seluruh riwayat absensi dan nilainya?`
    );
    if (!ok) return;

    setLoading(true, `Menghapus ${ids.length} siswa terpilih...`);
    try {
      const res = await deleteStudentsBatchWithFallback(ids);
      state.selectedStudentIds.clear();
      if (res?.data) applyServerData(res.data);
      showToast(`Berhasil menghapus ${ids.length} siswa terpilih.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  $('btn-clear-class-students').addEventListener('click', async () => {
    if (!state.selectedClassId) return;
    const cls = state.classes.find((c) => c.id === state.selectedClassId);
    const students = getStudentsByClass(state.selectedClassId);
    if (!cls || students.length === 0) return;

    const ok = await confirmAction(
      'Kosongkan Seluruh Siswa Kelas Ini',
      `Hapus SELURUH ${students.length} siswa pada kelas "${cls.nama_kelas}" beserta riwayat absensi dan nilainya? (Nama kelas "${cls.nama_kelas}" tetap dipertahankan).`
    );
    if (!ok) return;

    setLoading(true, `Menghapus seluruh siswa kelas ${cls.nama_kelas}...`);
    try {
      let res;
      try {
        res = await apiPost('deleteStudentsByClass', { class_id: cls.id });
      } catch (err) {
        if (String(err.message || '').includes('tidak dikenali')) {
          res = await deleteStudentsBatchWithFallback(students.map((s) => s.id));
        } else {
          throw err;
        }
      }
      state.selectedStudentIds.clear();
      if (res?.data) applyServerData(res.data);
      showToast(`Seluruh siswa pada kelas ${cls.nama_kelas} berhasil dihapus.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  $('students-tbody').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-student]');
    if (editBtn) {
      const std = state.students.find((s) => s.id === editBtn.dataset.editStudent);
      if (!std) return;
      $('dlg-student-title').textContent = 'Edit Data Siswa';
      $('std-id').value = std.id;
      $('std-nis').value = std.nis || '';
      $('std-nisn').value = std.nisn || '';
      $('std-name').value = std.nama_lengkap;
      $('dialog-student').showModal();
      return;
    }
    const delBtn = e.target.closest('[data-del-student]');
    if (delBtn) {
      const std = state.students.find((s) => s.id === delBtn.dataset.delStudent);
      if (!std) return;
      const ok = await confirmAction('Hapus Siswa', `Hapus siswa "${std.nama_lengkap}" beserta riwayat absensi dan nilainya?`);
      if (!ok) return;
      setLoading(true, 'Menghapus siswa...');
      try {
        const res = await apiPost('deleteStudent', { id: std.id });
        applyServerData(res.data);
        showToast('Data siswa berhasil dihapus.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoading(false);
      }
    }
  });

  $('form-student').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      id: $('std-id').value,
      class_id: state.selectedClassId,
      nis: String($('std-nis').value).trim(),
      nisn: String($('std-nisn').value).trim(),
      nama_lengkap: $('std-name').value.trim()
    };
    if (!payload.nama_lengkap) return;
    $('dialog-student').close();
    setLoading(true, 'Menyimpan data siswa...');
    try {
      const res = await apiPost('saveStudent', { payload });
      applyServerData(res.data);
      showToast('Data siswa berhasil disimpan.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // Input Absensi Harian
  $('att-class-select').addEventListener('change', (e) => {
    state.selectedClassId = e.target.value;
    renderAttendanceInput();
  });
  $('att-date-input').addEventListener('change', renderAttendanceInput);
  $('att-input-tbody').addEventListener('change', () => updateAttendanceDaySummary(false));

  $('btn-hadir-semua').addEventListener('click', () => {
    document.querySelectorAll('#att-input-tbody input[type="radio"][value="H"]').forEach((r) => {
      r.checked = true;
    });
    updateAttendanceDaySummary(false);
    showToast('Seluruh siswa ditandai Hadir (H). Ubah siswa yang tidak hadir lalu klik Simpan.', 'info');
  });

  $('btn-save-attendance').addEventListener('click', async () => {
    const classId = $('att-class-select').value;
    const tanggal = $('att-date-input').value;
    const students = getStudentsByClass(classId);
    if (!classId || !tanggal || students.length === 0) {
      showToast('Pilih kelas yang memiliki siswa dan tanggal pertemuan.', 'error');
      return;
    }

    const records = [];
    let missing = 0;
    students.forEach((std) => {
      const checked = document.querySelector(`input[name="att_${CSS.escape(std.id)}"]:checked`);
      if (checked) records.push({ student_id: std.id, status: checked.value });
      else missing++;
    });

    if (missing > 0) {
      showToast(`Masih ada ${missing} siswa belum dipilih status kehadirannya.`, 'error');
      return;
    }

    setLoading(true, 'Menyimpan data absensi...');
    try {
      const res = await apiPost('saveAttendance', {
        payload: {
          class_id: classId,
          tanggal,
          tahun_ajaran: state.settings.tahun_ajaran,
          semester: state.settings.semester,
          records
        }
      });
      applyServerData(res.data);
      showToast(`Absensi tanggal ${tanggal} berhasil disimpan.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  $('btn-reset-attendance').addEventListener('click', async () => {
    const classId = $('att-class-select').value;
    const tanggal = $('att-date-input').value;
    if (!classId || !tanggal) return;
    const ok = await confirmAction('Hapus Absensi Tanggal Ini', `Hapus seluruh data absensi pada tanggal ${tanggal} untuk kelas ini?`);
    if (!ok) return;

    setLoading(true, 'Menghapus absensi tanggal terpilih...');
    try {
      const res = await apiPost('deleteAttendanceDate', { class_id: classId, tanggal });
      applyServerData(res.data);
      showToast(`Data absensi tanggal ${tanggal} dihapus.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // Rekap Absensi Filter & Ekspor
  ['recap-att-class', 'recap-att-mode', 'recap-att-month', 'recap-att-ta', 'recap-att-sem'].forEach((id) => {
    $(id).addEventListener('change', renderAttendanceRecap);
    $(id).addEventListener('input', renderAttendanceRecap);
  });
  $('btn-print-att').addEventListener('click', printAttendanceReport);
  $('btn-xlsx-att').addEventListener('click', exportAttendanceXlsx);

  // Modul Penilaian
  ['grd-class-select', 'grd-ta-input', 'grd-sem-select'].forEach((id) => {
    $(id).addEventListener('change', renderGradesWorkspace);
    $(id).addEventListener('input', renderGradesWorkspace);
  });

  document.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeGradeType = btn.dataset.gtype;
      state.selectedAssessmentId = '';
      renderGradesWorkspace();
    });
  });

  $('assessment-session-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-select-ass]');
    if (!btn) return;
    state.selectedAssessmentId = btn.dataset.selectAss;
    renderGradesWorkspace();
  });

  $('btn-add-session').addEventListener('click', () => {
    const classId = $('grd-class-select').value;
    const ta = $('grd-ta-input').value.trim() || state.settings.tahun_ajaran;
    const sem = $('grd-sem-select').value;
    const tipe = state.activeGradeType;
    if (!classId) return;

    if (tipe === 'UH' && getScopedAssessments(classId, ta, sem, 'UH').length >= 10) {
      showToast('Ulangan Harian (UH) sudah mencapai batas maksimal 10 kali dalam 1 semester.', 'error');
      return;
    }

    $('dlg-session-title').textContent = `Tambah Sesi ${tipe === 'UH' ? 'Ulangan Harian' : 'Latihan Harian'}`;
    $('new-ass-date').value = todayISO();
    $('new-ass-desc').value = '';
    $('dialog-session').showModal();
  });

  $('form-session').addEventListener('submit', async (e) => {
    e.preventDefault();
    const classId = $('grd-class-select').value;
    const ta = $('grd-ta-input').value.trim() || state.settings.tahun_ajaran;
    const sem = $('grd-sem-select').value;
    const tipe = state.activeGradeType;
    const tanggal = $('new-ass-date').value;
    const deskripsi = $('new-ass-desc').value.trim();
    if (!tanggal || !deskripsi) return;

    $('dialog-session').close();
    setLoading(true, `Membuat sesi ${tipe} baru...`);
    try {
      const res = await apiPost('saveAssessment', {
        payload: { class_id: classId, tahun_ajaran: ta, semester: sem, tipe, tanggal, deskripsi }
      });
      state.selectedAssessmentId = res.result.assessment_id;
      applyServerData(res.data);
      showToast(`Sesi ${tipe} berhasil dibuat.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  $('btn-fill-zero').addEventListener('click', () => {
    document.querySelectorAll('#score-editor-tbody .score-input').forEach((inp) => {
      if (inp.value.trim() === '') inp.value = '0';
    });
  });

  $('score-editor-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const classId = $('grd-class-select').value;
    const ta = $('grd-ta-input').value.trim() || state.settings.tahun_ajaran;
    const sem = $('grd-sem-select').value;
    const tipe = state.activeGradeType;
    const tanggal = $('ass-date-input').value;
    const deskripsi = $('ass-desc-input').value.trim();

    if (!tanggal) {
      showToast('Tanggal penilaian wajib diisi.', 'error');
      return;
    }

    const grades = [];
    for (const inp of document.querySelectorAll('#score-editor-tbody .score-input')) {
      const raw = inp.value.trim();
      if (raw !== '') {
        const num = Number(raw);
        if (Number.isNaN(num) || num < 0 || num > 100) {
          inp.focus();
          showToast('Nilai siswa harus berada di rentang 0 sampai 100.', 'error');
          return;
        }
      }
      grades.push({ student_id: inp.dataset.gradeStudent, nilai: raw });
    }

    setLoading(true, 'Menyimpan tanggal & nilai siswa...');
    try {
      const res = await apiPost('saveAssessment', {
        payload: {
          id: state.selectedAssessmentId || '',
          class_id: classId,
          tahun_ajaran: ta,
          semester: sem,
          tipe,
          tanggal,
          deskripsi,
          grades
        }
      });
      state.selectedAssessmentId = res.result.assessment_id;
      applyServerData(res.data);
      showToast('Nilai siswa berhasil disimpan ke Google Sheets.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  $('btn-delete-session').addEventListener('click', async () => {
    if (!state.selectedAssessmentId) return;
    const ok = await confirmAction('Hapus Sesi Penilaian', 'Hapus sesi penilaian ini beserta seluruh nilai siswa pada sesi tersebut?');
    if (!ok) return;

    setLoading(true, 'Menghapus sesi penilaian...');
    try {
      const res = await apiPost('deleteAssessment', { id: state.selectedAssessmentId });
      state.selectedAssessmentId = '';
      applyServerData(res.data);
      showToast('Sesi penilaian berhasil dihapus.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });

  // Rekap Rapor Filter & Ekspor
  ['rapor-class-select', 'rapor-ta-input', 'rapor-sem-select'].forEach((id) => {
    $(id).addEventListener('change', renderRaporRecap);
    $(id).addEventListener('input', renderRaporRecap);
  });
  $('btn-print-rapor').addEventListener('click', printRaporReport);
  $('btn-xlsx-rapor').addEventListener('click', exportRaporXlsx);

  // Jurnal Pembelajaran (Per Kelas)
  ['jrn-class-select', 'jrn-ta-input', 'jrn-sem-select', 'jrn-search'].forEach((id) => {
    $(id).addEventListener('change', renderJournals);
    $(id).addEventListener('input', renderJournals);
  });
  $('btn-print-journal').addEventListener('click', printJournalReport);
  $('btn-xlsx-journal').addEventListener('click', exportJournalXlsx);

  $('btn-add-journal').addEventListener('click', () => {
    const classId = $('jrn-class-select').value;
    if (!classId) return;
    const cls = state.classes.find((c) => c.id === classId);
    $('dlg-journal-title').textContent = `Tambah Jurnal — ${cls ? cls.nama_kelas : ''}`;
    $('jrn-id').value = '';
    $('jrn-date').value = todayISO();
    $('jrn-materi').value = '';
    $('jrn-keterangan').value = '';
    $('dialog-journal').showModal();
  });

  $('journals-tbody').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-journal]');
    if (editBtn) {
      const j = state.journals.find((item) => item.id === editBtn.dataset.editJournal);
      if (!j) return;
      const cls = state.classes.find((c) => c.id === j.class_id);
      $('dlg-journal-title').textContent = `Edit Jurnal — ${cls ? cls.nama_kelas : ''}`;
      $('jrn-id').value = j.id;
      $('jrn-date').value = j.tanggal || todayISO();
      $('jrn-materi').value = j.materi || '';
      $('jrn-keterangan').value = j.keterangan || '';
      $('dialog-journal').showModal();
      return;
    }
    const delBtn = e.target.closest('[data-del-journal]');
    if (delBtn) {
      const j = state.journals.find((item) => item.id === delBtn.dataset.delJournal);
      if (!j) return;
      const ok = await confirmAction('Hapus Jurnal Pembelajaran', `Hapus catatan jurnal tanggal ${formatTanggalIndo(j.tanggal)}?`);
      if (!ok) return;
      setLoading(true, 'Menghapus catatan jurnal...');
      try {
        const res = await apiPost('deleteJournal', { id: j.id });
        applyServerData(res.data);
        showToast('Catatan jurnal berhasil dihapus.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setLoading(false);
      }
    }
  });

  $('form-journal').addEventListener('submit', async (e) => {
    e.preventDefault();
    const classId = $('jrn-class-select').value;
    const ta = $('jrn-ta-input').value.trim() || state.settings.tahun_ajaran;
    const selSem = $('jrn-sem-select').value;
    const sem = selSem === 'ALL' ? state.settings.semester : selSem;

    const payload = {
      id: $('jrn-id').value,
      class_id: classId,
      tahun_ajaran: ta,
      semester: sem,
      tanggal: $('jrn-date').value,
      materi: $('jrn-materi').value.trim(),
      keterangan: $('jrn-keterangan').value.trim()
    };
    if (!payload.class_id || !payload.tanggal || !payload.materi) return;

    $('dialog-journal').close();
    setLoading(true, 'Menyimpan jurnal pembelajaran...');
    try {
      const res = await apiPost('saveJournal', { payload });
      applyServerData(res.data);
      showToast('Jurnal pembelajaran berhasil disimpan.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  });
}

function registerPwaServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function readCachedData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CACHE_DATA);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

async function initApp() {
  registerPwaServiceWorker();
  if (Object.hasOwn(HTMLElement.prototype, 'popover')) {
    $('toast-region').setAttribute('popover', 'manual');
  }
  $('att-date-input').value = todayISO();
  $('recap-att-month').value = currentMonthISO();
  setupLightDismissFallback();
  bindEvents();

  const savedUrl = localStorage.getItem(STORAGE_KEYS.GAS_URL) || DEFAULT_GAS_URL;
  const savedToken = localStorage.getItem(STORAGE_KEYS.TOKEN) || '';

  $('gas-url-input').value = savedUrl;
  $('api-url-details').open = !savedUrl;

  if (savedUrl && savedToken) {
    state.gasUrl = savedUrl;
    state.token = savedToken;
    const cachedData = readCachedData();

    // Langsung masuk ke aplikasi tanpa menampilkan layar login
    showAppView();

    if (cachedData) {
      applyServerData(cachedData, false);
      const syncBtn = $('btn-sync');
      syncBtn.textContent = 'Menyinkronkan...';
      syncBtn.disabled = true;
      try {
        const res = await apiGet('loadAll');
        applyServerData(res.data, true);
      } catch (err) {
        if (!String(err.message || '').startsWith('UNAUTHORIZED:')) {
          showToast('Offline: menampilkan data terakhir yang tersimpan di perangkat.', 'info');
        }
      } finally {
        syncBtn.textContent = 'Sinkronkan';
        syncBtn.disabled = false;
      }
    } else {
      setLoading(true, 'Memulihkan sesi & menyinkronkan data...');
      try {
        const res = await apiGet('loadAll');
        applyServerData(res.data, true);
      } catch (err) {
        if (!String(err.message || '').startsWith('UNAUTHORIZED:')) {
          showLoginView();
          showToast('Gagal terhubung ke server. Periksa koneksi internet Anda.', 'error');
        }
      } finally {
        setLoading(false);
      }
    }
  } else {
    showLoginView();
  }
}

document.addEventListener('DOMContentLoaded', initApp);
