// Modern dropdowns. Browsers draw the open list of a plain <select> themselves (the grey box), and
// CSS can't restyle it. This swaps each <select> for a styled button + list that matches the site,
// while keeping the real <select> in the page (hidden) so every existing `.value`, `change` listener
// and form check in app.js keeps working untouched. Selects added later are enhanced automatically.
(function () {
  const valueDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const CHEVRON = '<svg class="dd-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>';
  const CHECK = '<svg class="dd-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

  let open = null; // { close() } for whichever list is showing

  function enhance(select) {
    if (select.dataset.ddReady || select.multiple) return;
    select.dataset.ddReady = '1';

    const wrap = document.createElement('div');
    wrap.className = 'dd';
    if (select.classList.contains('myl-status-select')) wrap.classList.add('dd-inline');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    const label = document.createElement('span');
    label.className = 'dd-label';
    btn.appendChild(label);
    btn.insertAdjacentHTML('beforeend', CHEVRON);

    select.parentNode.insertBefore(wrap, select);
    wrap.appendChild(btn);
    wrap.appendChild(select);
    select.classList.add('dd-native');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    // A <label for="..."> click or a script calling select.focus() should land on the visible button.
    select.addEventListener('focus', () => btn.focus());

    function sync() {
      const opt = select.options[select.selectedIndex];
      label.textContent = opt ? opt.textContent : '';
      btn.classList.toggle('dd-placeholder', !!opt && opt.value === '');
      btn.disabled = select.disabled;
    }
    sync();

    // Programmatic `select.value = x` doesn't fire any event, so hook the setter on this element.
    Object.defineProperty(select, 'value', {
      configurable: true,
      get() { return valueDesc.get.call(this); },
      set(v) { valueDesc.set.call(this, v); sync(); }
    });
    new MutationObserver(sync).observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });

    btn.addEventListener('click', () => (btn.getAttribute('aria-expanded') === 'true' ? open && open.close() : openList()));
    btn.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); openList(); }
    });

    function openList() {
      if (open) open.close();
      const options = Array.from(select.options);
      const panel = document.createElement('div');
      panel.className = 'dd-panel';
      panel.setAttribute('role', 'listbox');
      panel.style.fontSize = getComputedStyle(btn).fontSize;
      const items = [];
      let lastGroup = null;
      options.forEach((opt, i) => {
        const group = opt.parentNode.tagName === 'OPTGROUP' ? opt.parentNode : null;
        if (group && group !== lastGroup) {
          const h = document.createElement('div');
          h.className = 'dd-group';
          h.textContent = group.label;
          panel.appendChild(h);
        }
        lastGroup = group;
        const el = document.createElement('div');
        el.className = 'dd-option' + (opt.value === '' ? ' dd-empty' : '') + (opt.disabled ? ' dd-disabled' : '');
        el.setAttribute('role', 'option');
        el.id = 'dd-opt-' + Math.random().toString(36).slice(2, 8);
        el.innerHTML = '<span></span>' + CHECK;
        el.firstChild.textContent = opt.textContent;
        const selected = i === select.selectedIndex;
        if (selected) el.classList.add('dd-selected');
        el.setAttribute('aria-selected', selected ? 'true' : 'false');
        el.addEventListener('mousemove', () => setActive(items.indexOf(el)));
        el.addEventListener('click', () => choose(i));
        panel.appendChild(el);
        items.push(el);
      });
      document.body.appendChild(panel);

      let active = Math.max(0, select.selectedIndex);
      function setActive(n, scroll) {
        if (n < 0 || n >= items.length) return;
        if (items[active]) items[active].classList.remove('dd-active');
        active = n;
        items[n].classList.add('dd-active');
        btn.setAttribute('aria-activedescendant', items[n].id);
        if (scroll) items[n].scrollIntoView({ block: 'nearest' });
      }
      function step(dir) {
        let n = active + dir;
        while (n >= 0 && n < items.length && options[n].disabled) n += dir;
        if (n >= 0 && n < items.length) setActive(n, true);
      }
      function choose(i) {
        if (options[i].disabled) return;
        const changed = select.selectedIndex !== i;
        select.selectedIndex = i;
        sync();
        close();
        btn.focus();
        if (changed) {
          select.dispatchEvent(new Event('input', { bubbles: true }));
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }

      function place() {
        const r = btn.getBoundingClientRect();
        const vh = window.innerHeight;
        panel.style.minWidth = r.width + 'px';
        panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - panel.offsetWidth - 8)) + 'px';
        const below = vh - r.bottom - 12, above = r.top - 12;
        const want = Math.min(panel.scrollHeight, 320);
        if (want > below && above > below) {
          panel.style.maxHeight = Math.min(320, above) + 'px';
          panel.style.top = Math.max(8, r.top - 6 - panel.offsetHeight) + 'px';
          panel.classList.add('dd-up');
        } else {
          panel.style.maxHeight = Math.min(320, below) + 'px';
          panel.style.top = r.bottom + 6 + 'px';
        }
      }
      place();
      setActive(active, true);
      btn.setAttribute('aria-expanded', 'true');
      wrap.classList.add('dd-open');
      requestAnimationFrame(() => panel.classList.add('dd-in'));

      let typed = '', typedTimer = null;
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); close(); btn.focus(); }
        else if (e.key === 'Tab') close();
        else if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
        else if (e.key === 'Home') { e.preventDefault(); setActive(0, true); }
        else if (e.key === 'End') { e.preventDefault(); setActive(items.length - 1, true); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
        else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
          typed += e.key.toLowerCase();
          clearTimeout(typedTimer);
          typedTimer = setTimeout(() => { typed = ''; }, 700);
          const hit = options.findIndex(o => !o.disabled && o.textContent.trim().toLowerCase().startsWith(typed));
          if (hit >= 0) setActive(hit, true);
        }
      }
      function onOutside(e) { if (!panel.contains(e.target) && !btn.contains(e.target)) close(); }
      function onScroll(e) { if (!panel.contains(e.target)) close(); }
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('pointerdown', onOutside, true);
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', close);

      function close() {
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', close);
        panel.remove();
        btn.setAttribute('aria-expanded', 'false');
        btn.removeAttribute('aria-activedescendant');
        wrap.classList.remove('dd-open');
        if (open && open.panel === panel) open = null;
      }
      open = { close, panel };
    }
  }

  function enhanceAll(root) {
    if (root.matches && root.matches('select')) enhance(root);
    if (root.querySelectorAll) root.querySelectorAll('select').forEach(enhance);
  }
  enhanceAll(document);
  new MutationObserver((muts) => {
    muts.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) enhanceAll(n); }));
  }).observe(document.body, { childList: true, subtree: true });
})();
