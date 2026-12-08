// iPad PWA-safe Custom Modal & Toast helpers (replaces native prompt/alert)

let toastTimer = null;

export function showToast(message, type = 'info', durationMs = 2600) {
  let el = document.getElementById('appToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'appToast';
    el.className = 'app-toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `app-toast show ${type}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, durationMs);
}

function getModalElements() {
  return {
    backdrop: document.getElementById('appModalBackdrop'),
    title: document.getElementById('appModalTitle'),
    body: document.getElementById('appModalBody'),
    btnCancel: document.getElementById('appModalCancel'),
    btnConfirm: document.getElementById('appModalConfirm')
  };
}

let activeModalDismiss = null;

function dismissActiveModalIfAny() {
  if (typeof activeModalDismiss === 'function') {
    const fn = activeModalDismiss;
    activeModalDismiss = null;
    fn();
  }
}

export function showPromptModal({ title, defaultValue = '', placeholder = '' }) {
  dismissActiveModalIfAny();
  return new Promise((resolve) => {
    const { backdrop, title: titleEl, body, btnCancel, btnConfirm } = getModalElements();
    titleEl.textContent = title;
    body.innerHTML = '';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'modal-input';
    input.value = defaultValue;
    input.placeholder = placeholder;
    body.appendChild(input);

    btnCancel.style.display = 'inline-block';
    btnConfirm.textContent = 'Save';

    let closed = false;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') close(null);
    };
    const onBackdropClick = (e) => {
      if (e.target === backdrop) close(null);
    };
    const close = (val) => {
      if (closed) return;
      closed = true;
      if (activeModalDismiss === dismiss) activeModalDismiss = null;
      backdrop.classList.remove('open');
      btnCancel.onclick = null;
      btnConfirm.onclick = null;
      input.onkeydown = null;
      backdrop.removeEventListener('click', onBackdropClick);
      window.removeEventListener('keydown', onKeyDown);
      resolve(val);
    };
    const dismiss = () => close(null);
    activeModalDismiss = dismiss;

    btnCancel.onclick = () => close(null);
    btnConfirm.onclick = () => close(input.value);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') close(input.value);
      if (e.key === 'Escape') close(null);
    };
    backdrop.addEventListener('click', onBackdropClick);
    window.addEventListener('keydown', onKeyDown);

    backdrop.classList.add('open');
    setTimeout(() => {
      input.focus();
      input.select();
    }, 30);
  });
}

export function showSelectModal({ title, label = '', options = [] }) {
  dismissActiveModalIfAny();
  return new Promise((resolve) => {
    const { backdrop, title: titleEl, body, btnCancel, btnConfirm } = getModalElements();
    titleEl.textContent = title;
    body.innerHTML = '';

    if (label) {
      const p = document.createElement('p');
      p.className = 'modal-desc';
      p.textContent = label;
      body.appendChild(p);
    }

    const select = document.createElement('select');
    select.className = 'modal-input';
    options.forEach((opt) => {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (opt.selected) o.selected = true;
      select.appendChild(o);
    });
    body.appendChild(select);

    btnCancel.style.display = 'inline-block';
    btnConfirm.textContent = 'OK';

    let closed = false;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') close(null);
    };
    const onBackdropClick = (e) => {
      if (e.target === backdrop) close(null);
    };
    const close = (val) => {
      if (closed) return;
      closed = true;
      if (activeModalDismiss === dismiss) activeModalDismiss = null;
      backdrop.classList.remove('open');
      btnCancel.onclick = null;
      btnConfirm.onclick = null;
      backdrop.removeEventListener('click', onBackdropClick);
      window.removeEventListener('keydown', onKeyDown);
      resolve(val);
    };
    const dismiss = () => close(null);
    activeModalDismiss = dismiss;

    btnCancel.onclick = () => close(null);
    btnConfirm.onclick = () => close(select.value);
    backdrop.addEventListener('click', onBackdropClick);
    window.addEventListener('keydown', onKeyDown);

    backdrop.classList.add('open');
    setTimeout(() => select.focus(), 30);
  });
}

export function showConfirmModal({ title, message }) {
  dismissActiveModalIfAny();
  return new Promise((resolve) => {
    const { backdrop, title: titleEl, body, btnCancel, btnConfirm } = getModalElements();
    titleEl.textContent = title;
    body.innerHTML = `<p class="modal-desc"></p>`;
    body.querySelector('.modal-desc').textContent = message;

    btnCancel.style.display = 'inline-block';
    btnConfirm.textContent = 'Confirm';

    let closed = false;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') close(false);
    };
    const onBackdropClick = (e) => {
      if (e.target === backdrop) close(false);
    };
    const close = (val) => {
      if (closed) return;
      closed = true;
      if (activeModalDismiss === dismiss) activeModalDismiss = null;
      backdrop.classList.remove('open');
      btnCancel.onclick = null;
      btnConfirm.onclick = null;
      backdrop.removeEventListener('click', onBackdropClick);
      window.removeEventListener('keydown', onKeyDown);
      resolve(val);
    };
    const dismiss = () => close(false);
    activeModalDismiss = dismiss;

    btnCancel.onclick = () => close(false);
    btnConfirm.onclick = () => close(true);
    backdrop.addEventListener('click', onBackdropClick);
    window.addEventListener('keydown', onKeyDown);

    backdrop.classList.add('open');
  });
}
