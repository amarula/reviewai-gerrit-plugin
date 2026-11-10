(function(global) {
  const reviewAi = global.ReviewAi;
  const maxFileBytes = 64 * 1024;
  const maxAttachments = 8;
  const fileType = 'reviewai-changed-file';
  const menuTitle = 'Changed file';
  const snapshots = new WeakMap();
  const views = new Set();

  function shortenPath(path, width, measure) {
    if (measure(path) <= width) return path;
    const slash = path.lastIndexOf('/');
    const filename = path.slice(slash + 1);
    if (slash >= 0 && measure(`…/${filename}`) <= width) {
      let suffix = path.slice(path.indexOf('/') + 1);
      while (measure(`…/${suffix}`) > width) {
        suffix = suffix.slice(suffix.indexOf('/') + 1);
      }
      return `…/${suffix}`;
    }
    if (measure(filename) <= width) return filename;
    const letters = Array.from(filename);
    const compact = count => '…' + letters.slice(letters.length - count).join('');
    let low = 0;
    let high = letters.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (measure(compact(middle)) <= width) low = middle;
      else high = middle - 1;
    }
    return compact(low);
  }

  function parseReference(reference) {
    const match = /^reviewai-file:([1-9]\d*):([0-9a-f]{40}):([^\s#]+)(?:#L([1-9]\d*)-L([1-9]\d*))?$/.exec(reference || '');
    if (!match) return null;
    try {
      const path = decodeURIComponent(match[3]);
      if (!path || path.startsWith('/') || path.includes('\0') ||
          path.split('/').some(part => !part || part === '.' || part === '..')) return null;
      const file = {change: Number(match[1]), revision: match[2], path};
      if (match[4]) {
        file.start_line = Number(match[4]);
        file.end_line = Number(match[5]);
        if (!Number.isSafeInteger(file.start_line) || !Number.isSafeInteger(file.end_line) ||
            file.end_line < file.start_line) return null;
      }
      return file;
    } catch {
      return null;
    }
  }

  function toContextItem(reference) {
    const file = parseReference(reference);
    const range = file?.start_line ? `:${file.start_line}–${file.end_line}` : '';
    return file ? {
      type_id: fileType,
      identifier: reference,
      link: '',
      title: `${file.path}${range} @ ${file.revision.slice(0, 8)}`,
      tooltip: `${range ? `Lines ${file.start_line}–${file.end_line}` : 'Whole file'} at revision ${file.revision}`,
    } : undefined;
  }

  function revisionId(change, revision) {
    if (!change) return null;
    if (!revision) return change.current_revision;
    const match = Object.entries(change.revisions || {}).find(
      ([, info]) => info._number === revision._number
    );
    return (match && match[0]) || (revision.commit && revision.commit.commit);
  }

  class ReviewAiCodeContext extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({mode: 'open'}).innerHTML = `
        <style>
          :host { display: contents; }
          #picker { position: fixed; inset: auto; margin: 0; padding: var(--spacing-xl, 16px);
            box-sizing: border-box; max-width: calc(100vw - 24px);
            max-height: calc(100dvh - 24px); overflow: auto;
            color: var(--primary-text-color, #222);
            font-family: var(--font-family, Roboto, Arial, sans-serif);
            font-size: var(--font-size-normal, 14px);
            line-height: var(--line-height-normal, 20px);
            background: var(--dialog-background-color, #fff);
            border: 1px solid var(--border-color, #ccc);
            border-radius: var(--border-radius, 4px);
            box-shadow: var(--elevation-level-5,
              0 4px 4px #3c40434d, 0 8px 12px 6px #3c404326); }
          h3 { margin: 0 0 var(--spacing-l, 12px);
            font-family: var(--header-font-family, var(--font-family, Roboto, Arial, sans-serif));
            font-size: var(--font-size-h3, 16px); font-weight: var(--font-weight-h3, 400);
            line-height: var(--line-height-h3, 24px); }
          label, legend { color: var(--deemphasized-text-color, #5f6368);
            font-weight: var(--font-weight-medium, 500); }
          label { display: block; margin-bottom: var(--spacing-s, 4px); }
          input[type=number] { box-sizing: border-box; width: 100%; min-width: 0;
            border: 1px solid var(--border-color, #ccc);
            border-radius: var(--border-radius, 4px); padding: var(--spacing-s, 4px);
            font: inherit;
            color: var(--primary-text-color, #222);
            background: var(--view-background-color, #fff); }
          button { display: inline-flex; align-items: center; justify-content: center;
            min-height: 32px; border: 0; border-radius: var(--border-radius, 4px);
            padding: var(--spacing-s, 4px) var(--spacing-m, 8px); font: inherit;
            font-family: var(--header-font-family, var(--font-family, Roboto, Arial, sans-serif));
            font-weight: var(--font-weight-medium, 500);
            color: var(--default-button-text-color, #1565c0); background: transparent;
            cursor: pointer; }
          #attach { color: var(--primary-button-background-color, #1565c0); }
          button:enabled:hover { background: var(--hover-background-color, #a1c2fa33); }
          button:disabled, #attach:disabled, #files:disabled, input:disabled {
            color: var(--disabled-foreground, #999); cursor: default; }
          button:focus-visible, input:focus-visible, #preview:focus-visible {
            outline: 2px solid var(--primary-button-background-color, #1565c0);
            outline-offset: 2px; }
          #files { justify-content: space-between; width: 100%; min-width: 0;
            box-sizing: border-box; border: 1px solid var(--border-color, #ccc);
            color: var(--primary-text-color, #222); font-family: inherit; font-weight: inherit;
            background: var(--select-background-color, #f1f3f4); text-align: left; }
          #file-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          #files md-icon { flex-shrink: 0; }
          md-menu { max-height: 280px;
            --md-menu-container-color: var(--dialog-background-color, #fff);
            --md-menu-item-label-text-color: var(--primary-text-color, #222);
            --md-menu-item-icon-color: var(--primary-text-color, #222);
            --md-menu-item-hover-label-text-color: var(--primary-text-color, #222);
            --md-menu-item-focus-label-text-color: var(--primary-text-color, #222);
            --md-menu-item-pressed-label-text-color: var(--primary-text-color, #222);
            --md-menu-item-hover-icon-color: var(--primary-text-color, #222);
            --md-menu-item-focus-icon-color: var(--primary-text-color, #222);
            --md-menu-item-pressed-icon-color: var(--primary-text-color, #222); }
          md-menu-item { white-space: nowrap;
            --md-menu-item-top-space: var(--spacing-s, 4px);
            --md-menu-item-bottom-space: var(--spacing-s, 4px);
            --md-menu-item-leading-space: var(--spacing-m, 8px);
            --md-menu-item-trailing-space: var(--spacing-m, 8px);
            --md-menu-item-one-line-container-height: 24px; }
          #actions { display: flex; justify-content: flex-end; gap: var(--spacing-l, 12px);
            margin-top: var(--spacing-xl, 16px); }
          #status, #attachment-count, #range-status { margin-top: var(--spacing-m, 8px);
            color: var(--deemphasized-text-color, #5f6368);
            font-size: var(--font-size-small, 12px); line-height: var(--line-height-small, 16px); }
          #range-option { display: flex; align-items: center; gap: var(--spacing-m, 8px);
            margin-top: var(--spacing-l, 12px); color: var(--primary-text-color, #222);
            font-weight: var(--font-weight-normal, 400); }
          md-checkbox { background-color: var(--background-color-primary, #fff);
            --md-sys-color-primary: var(--checkbox-primary, #1565c0);
            --md-sys-color-on-primary: var(--checkbox-on-primary, #fff);
            --md-sys-color-on-surface: var(--checkbox-on-surface, #222);
            --md-sys-color-on-surface-variant: var(--checkbox-on-surface-variant, #5f6368);
            --md-checkbox-container-shape: 0px; }
          #range-fields { border: 0; margin: var(--spacing-l, 12px) 0 0; padding: 0; min-width: 0; }
          #range-fields[hidden] { display: none; }
          legend { padding: 0; margin-bottom: var(--spacing-m, 8px); }
          #line-inputs { display: flex; gap: var(--spacing-xl, 16px); margin-bottom: var(--spacing-m, 8px); }
          #line-inputs label { flex: 1; min-width: 0; }
          #preview-container { display: flex; height: 200px;
            border: 1px solid var(--border-color, #ccc); border-radius: var(--border-radius, 4px);
            background: var(--view-background-color, #fff); }
          #line-numbers, #preview { margin: 0; padding: var(--spacing-s, 4px);
            font-family: var(--monospace-font-family, 'Roboto Mono', monospace);
            font-size: var(--font-size-mono, 13px); line-height: var(--line-height-mono, 18px);
            color: var(--primary-text-color, #222);
            background: transparent; tab-size: 4; }
          #line-numbers { overflow: hidden; text-align: right; user-select: none; flex-shrink: 0;
            color: var(--deemphasized-text-color, #5f6368);
            background: var(--table-header-background-color, #f1f3f4);
            border-right: 1px solid var(--border-color, #ccc); }
          #preview { min-width: 0; flex: 1; border: 0; resize: none; white-space: pre; }
        </style>
        <section id="picker" popover="auto" role="dialog" aria-labelledby="title">
          <h3 id="title">Attach code</h3>
          <label id="file-title" for="files">Changed file</label>
          <button id="files" type="button" aria-label="Changed file for code context"
            aria-haspopup="menu" aria-controls="file-menu" aria-expanded="false" disabled>
            <span id="file-label">Choose a changed file…</span><md-icon>arrow_drop_down</md-icon>
          </button>
          <md-menu id="file-menu" anchor="files" anchor-corner="end-start" menu-corner="start-start"
            positioning="popover" no-vertical-flip y-offset="4" aria-labelledby="file-title"></md-menu>
          <div id="status" role="status"></div>
          <div id="attachment-count" role="status"></div>
          <label id="range-option"><md-checkbox id="range-toggle" aria-label="Select lines" disabled></md-checkbox> Select lines</label>
          <fieldset id="range-fields" hidden disabled>
            <legend>Code selection</legend>
            <div id="line-inputs">
              <label>Start line<input id="start-line" type="number" min="1" step="1"></label>
              <label>End line<input id="end-line" type="number" min="1" step="1"></label>
            </div>
            <div id="preview-container">
              <pre id="line-numbers" aria-hidden="true"></pre>
              <textarea id="preview" readonly wrap="off" spellcheck="false" aria-label="File preview"></textarea>
            </div>
          </fieldset>
          <div id="range-status" role="status" hidden></div>
          <div id="actions">
            <button id="finish" type="button">Finish</button>
            <button id="attach" type="button" disabled>Attach file</button>
          </div>
        </section>`;
      this._popover = this.shadowRoot.querySelector('#picker');
      this._select = this.shadowRoot.querySelector('#files');
      this._fileLabel = this.shadowRoot.querySelector('#file-label');
      this._fileMenu = this.shadowRoot.querySelector('#file-menu');
      this._attachButton = this.shadowRoot.querySelector('#attach');
      this._rangeToggle = this.shadowRoot.querySelector('#range-toggle');
      this._rangeFields = this.shadowRoot.querySelector('#range-fields');
      this._rangeStatus = this.shadowRoot.querySelector('#range-status');
      this._startLine = this.shadowRoot.querySelector('#start-line');
      this._endLine = this.shadowRoot.querySelector('#end-line');
      this._preview = this.shadowRoot.querySelector('#preview');
      this._lineNumbers = this.shadowRoot.querySelector('#line-numbers');
      this._previewGeneration = 0;
      this._select.addEventListener('click', () => this._openFileMenu());
      this._select.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          this._fileMenu.defaultFocus = event.key === 'ArrowUp' ? 'last-item' : 'first-item';
          this._openFileMenu();
        }
      });
      this._fileMenu.addEventListener('closed', () => this._select.setAttribute('aria-expanded', 'false'));
      this._rangeToggle.addEventListener('change', () => this._toggleRange());
      this._startLine.addEventListener('input', () => this._updateRange(true));
      this._endLine.addEventListener('input', () => this._updateRange(true));
      this._preview.addEventListener('select', () => {
        if (this.shadowRoot.activeElement === this._preview) this._selectCode();
      });
      this._preview.addEventListener('scroll', () => {
        this._lineNumbers.scrollTop = this._preview.scrollTop;
      });
      this._attachButton.addEventListener('click', () => this._attach());
      this.shadowRoot.querySelector('#finish').addEventListener('click', () => {
        this._close();
        this._anchor?.focus();
      });
      this._onMenuClick = event => this._handleMenuClick(event);
      this._onChipClick = event => this._handleChipClick(event);
      this._positionPopover = () => this._position();
      this._observer = new MutationObserver(() => this._connectNativeMenu());
      this._watched = new Set();
      this._generation = 0;
      this._popover.addEventListener('toggle', event => {
        if (event.newState === 'open') {
          global.addEventListener('resize', this._positionPopover);
          global.addEventListener('scroll', this._positionPopover, true);
        } else {
          this._fileMenu.open = false;
          global.removeEventListener('resize', this._positionPopover);
          global.removeEventListener('scroll', this._positionPopover, true);
        }
      });
    }

    set change(value) {
      this._change = value;
      this._scheduleLoad();
    }

    set revision(value) {
      this._revision = value;
      this._scheduleLoad();
    }

    connectedCallback() {
      views.add(this);
      this._scheduleLoad();
      this._connectNativeMenu();
      customElements.whenDefined('chat-panel').then(() => {
        if (this.isConnected) this._connectNativeMenu();
      });
    }

    disconnectedCallback() {
      views.delete(this);
      this._contextChips().forEach(chip => this._removeItem(chip.contextItem));
      this._close();
      this._observer.disconnect();
      this._watched.clear();
      this._nativeRoot?.removeEventListener('click', this._onMenuClick, true);
      this._promptRoot?.removeEventListener('click', this._onChipClick, true);
      this._nativeRoot = null;
      this._promptRoot = null;
      this._input = null;
      this._generation++;
      this._previewGeneration++;
      global.removeEventListener('resize', this._positionPopover);
      global.removeEventListener('scroll', this._positionPopover, true);
      this._key = null;
    }

    _scheduleLoad() {
      if (this._scheduled) return;
      this._scheduled = true;
      queueMicrotask(() => {
        this._scheduled = false;
        if (this.isConnected) this._syncScope();
      });
    }

    _syncScope() {
      const sha = revisionId(this._change, this._revision);
      const changeNumber = this._change && this._change._number;
      const key = `${changeNumber}:${sha}`;
      if (key === this._key) return;
      this._close();
      this._generation++;
      this._previewGeneration++;
      this._key = key;
      this._sha = sha;
      for (const chip of this._contextChips()) {
        const file = parseReference(chip.contextItem.identifier);
        if (!file || file.change !== changeNumber || file.revision !== sha) {
          this._removeItem(chip.contextItem);
        }
      }
    }

    // Gerrit 3.15 has no public picker callback. Keep the native menu adaptation here:
    // adapt our menu item and chip primary actions, using its normal chip events.
    _connectNativeMenu() {
      const endpoint = this.parentElement;
      const panel = endpoint?.querySelector('chat-panel');
      const panelRoot = panel?.shadowRoot;
      const promptRoot = panelRoot?.querySelector('prompt-box')?.shadowRoot;
      if (promptRoot && !promptRoot.querySelector('style[data-reviewai-prompt]')) {
        // Hide the inert context indicator without changing the implicit change context.
        const style = document.createElement('style');
        style.dataset.reviewaiPrompt = '';
        style.textContent = '.this-change-context { display: none; }';
        promptRoot.append(style);
      }
      const input = promptRoot?.querySelector('context-input-chip');
      const roots = [endpoint, panelRoot, promptRoot, input?.shadowRoot].filter(Boolean);
      if (roots.length !== this._watched.size || roots.some(root => !this._watched.has(root))) {
        this._observer.disconnect();
        this._watched = new Set(roots);
        roots.forEach(root => this._observer.observe(root, {childList: true, subtree: true}));
      }
      if (input?.shadowRoot !== this._nativeRoot) {
        this._close();
        this._nativeRoot?.removeEventListener('click', this._onMenuClick, true);
        this._promptRoot?.removeEventListener('click', this._onChipClick, true);
        this._input = input;
        this._nativeRoot = input?.shadowRoot;
        this._promptRoot = promptRoot;
        this._nativeRoot?.addEventListener('click', this._onMenuClick, true);
        this._promptRoot?.addEventListener('click', this._onChipClick, true);
      }
      this._nativeRoot?.querySelectorAll('#contextMenu md-menu-item').forEach((item, index) => {
        if (this._input.contextMenuItems?.[index]?.id === fileType) {
          item.style.setProperty('--md-menu-item-trailing-space', 'var(--spacing-xl, 16px)');
          Promise.resolve(item.updateComplete).then(() => {
            item.shadowRoot?.querySelector('li#item')?.style.setProperty('column-gap', '8px');
          });
        }
      });
      // Restored turns retain their chips for history, but attachments are one-shot drafts.
      this._contextChips().filter(chip => chip.contextItem.reviewai_consumed)
        .forEach(chip => this._removeItem(chip.contextItem));
      this._contextChips().forEach(chip => {
        chip.style.maxWidth = '100%';
        chip.style.minWidth = '0';
        const root = chip.shadowRoot;
        if (!root || root.querySelector('style[data-reviewai-chip-size]')) return;
        // Gerrit's host clips at 300px; constrain the inner chip so its remove action fits.
        const style = document.createElement('style');
        style.dataset.reviewaiChipSize = '';
        style.textContent = `
          md-filter-chip.context-chip { min-width: 0; max-width: 100%; box-sizing: border-box; }
          .context-chip-container { min-width: 0; }
          .context-chip-title { min-width: 0; overflow: hidden;
            text-overflow: ellipsis; white-space: nowrap; }
        `;
        root.append(style);
      });
      if (this._popover.matches(':popover-open')) {
        this._updateRange();
        this._position();
      }
    }

    _handleMenuClick(event) {
      const menu = this._nativeRoot?.querySelector('#contextMenu');
      const item = event.composedPath().find(node => node.localName === 'md-menu-item');
      if (!item || !menu?.contains(item)) return;
      const index = Array.from(menu.querySelectorAll('md-menu-item')).indexOf(item);
      if (this._input.contextMenuItems?.[index]?.id !== fileType) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      menu.open = false;
      this._openPicker();
    }

    _handleChipClick(event) {
      const path = event.composedPath();
      const chip = path.find(node => node.localName === 'context-chip' &&
        node.contextItem?.type_id === fileType);
      if (!chip || !path.some(node => node.classList?.contains('primary') &&
          node.classList.contains('action'))) return;
      const file = parseReference(chip.contextItem.identifier);
      if (!file || file.change !== this._change?._number ||
          file.revision !== revisionId(this._change, this._revision)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this._openPicker(file);
    }

    _openPicker(file) {
      this._anchor = this._nativeRoot.querySelector('#addContextChip');
      this._syncScope();
      const sidebarWidth = this.parentElement.querySelector('chat-panel').getBoundingClientRect().width;
      this._popover.style.width = `${sidebarWidth}px`;
      this._popover.showPopover();
      this._position();
      this._load(file);
    }

    _close() {
      this._fileMenu.open = false;
      if (this._popover.matches(':popover-open')) this._popover.hidePopover();
    }

    _openFileMenu() {
      if (this._select.disabled) return;
      this._fitFileOptions();
      this._select.setAttribute('aria-expanded', 'true');
      this._fileMenu.open = true;
    }

    _position() {
      if (!this._popover.matches(':popover-open')) return;
      if (!this._anchor?.isConnected) {
        this._close();
        return;
      }
      const anchor = this._anchor.getBoundingClientRect();
      this._fitFileOptions();
      const {width, height} = this._popover.getBoundingClientRect();
      const above = anchor.top - height - 8;
      const top = above >= 12 ? above : Math.min(anchor.bottom + 8, global.innerHeight - height - 12);
      this._popover.style.left = `${Math.max(12, Math.min(anchor.left, global.innerWidth - width - 12))}px`;
      this._popover.style.top = `${Math.max(12, top)}px`;
    }

    _fitFileOptions() {
      const style = global.getComputedStyle(this._select);
      // Reserve the dropdown arrow for the trigger and the icon/gap for menu items.
      const width = this._select.clientWidth - parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) - 24;
      const key = `${width}:${style.font}`;
      if (width <= 0 || key === this._optionLabelKey) return;
      this._optionLabelKey = key;
      this._textMeasure ||= document.createElement('canvas').getContext('2d');
      this._textMeasure.font = style.font;
      const measure = text => this._textMeasure.measureText(text).width;
      this._fileLabel.textContent = this._select.value
        ? shortenPath(this._select.value, width, measure) : 'Choose a changed file…';
      const menuWidth = this._select.getBoundingClientRect().width;
      this._fileMenu.style.minWidth = this._fileMenu.style.maxWidth = `${menuWidth}px`;
      for (const item of this._fileMenu.querySelectorAll('md-menu-item')) {
        item.querySelector('[slot=headline]').textContent =
          shortenPath(item.dataset.path, Math.max(0, menuWidth - 56), measure);
      }
    }

    _contextChips() {
      return Array.from(this._promptRoot?.querySelectorAll('context-chip.external-context') || [])
        .filter(chip => chip.contextItem?.type_id === fileType);
    }

    _removeItem(item) {
      const chip = this._contextChips().find(candidate => candidate.contextItem === item);
      chip?.dispatchEvent(new CustomEvent('remove-context-chip', {bubbles: true, composed: true}));
    }

    _reference() {
      const range = this._rangeToggle.checked
        ? `#L${this._startLine.valueAsNumber}-L${this._endLine.valueAsNumber}` : '';
      return `reviewai-file:${this._change?._number}:${this._sha}:${encodeURIComponent(this._select.value)}${range}`;
    }

    _attach() {
      if (this._attachButton.disabled || !this._input?.isConnected) return;
      const item = toContextItem(this._reference());
      if (!item) return;
      const chips = this._contextChips();
      if (!chips.some(chip => chip.contextItem.identifier === item.identifier)) {
        if (chips.length >= maxAttachments) return;
        this._input.dispatchEvent(new CustomEvent('context-item-added', {
          detail: item, bubbles: true, composed: true,
        }));
      }
    }

    _fileChanged(existing) {
      this._select.title = this._select.value;
      this._previewGeneration++;
      this._lineStarts = null;
      this._preview.value = '';
      this._lineNumbers.textContent = '';
      this._rangeToggle.checked = Boolean(existing?.start_line && this._select.value);
      this._rangeToggle.disabled = this._select.disabled || !this._select.value;
      this._startLine.value = existing?.start_line || '';
      this._endLine.value = existing?.end_line || '';
      this._toggleRange(Boolean(existing?.start_line));
    }

    _toggleRange(focusPreview = false) {
      const ranged = this._rangeToggle.checked;
      this._rangeFields.hidden = !ranged;
      this._rangeStatus.hidden = !ranged;
      this._attachButton.textContent = ranged ? 'Attach selection' : 'Attach file';
      if (ranged && !this._lineStarts) this._loadPreview(focusPreview);
      else this._updateRange();
      this._position();
    }

    async _loadPreview(focusPreview = false) {
      const generation = ++this._previewGeneration;
      const path = this._select.value;
      this._rangeFields.disabled = true;
      this._attachButton.disabled = true;
      this._rangeStatus.textContent = 'Loading file preview…';
      try {
        const response = await this.plugin.restApi().fetch('GET',
          `/changes/${this._change._number}/revisions/${this._sha}/files/${encodeURIComponent(path)}/content`
        );
        if (!response?.ok) throw new Error('Could not load file preview.');
        let encoded = await response.text();
        if (!this.isConnected || generation !== this._previewGeneration) return;
        if (response.headers.get('Content-Type')?.includes('application/json')) {
          encoded = JSON.parse(encoded.replace(/^\)\]\}'\s*/, ''));
        }
        if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxFileBytes / 3) * 4) {
          throw new Error('File preview exceeds 64 KiB.');
        }
        const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
        if (bytes.length > maxFileBytes || bytes.includes(0)) {
          throw new Error('Select a UTF-8 text file up to 64 KiB.');
        }
        const content = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes)
          .replace(/\r\n?/g, '\n');
        this._preview.value = content;
        this._lineStarts = [];
        for (let index = 0; index < content.length; index++) {
          if (index === 0 || content[index - 1] === '\n') this._lineStarts.push(index);
        }
        const count = this._lineStarts.length;
        this._lineNumbers.textContent = this._lineStarts.map((_, index) => index + 1).join('\n');
        this._startLine.max = this._endLine.max = count;
        this._startLine.value ||= count ? 1 : '';
        this._endLine.value ||= count || '';
        this._rangeFields.disabled = count === 0;
        this._updateRange(true);
        if (focusPreview && count && this._rangeToggle.checked && this._popover.matches(':popover-open')) {
          this._preview.focus();
          this._preview.scrollTop = (this._startLine.valueAsNumber - 1) *
            parseFloat(global.getComputedStyle(this._preview).lineHeight);
        }
      } catch (error) {
        if (this.isConnected && generation === this._previewGeneration) {
          this._rangeStatus.textContent = error instanceof Error ? error.message : 'Could not load file preview.';
          this._updateRange();
        }
      }
      this._position();
    }

    _updateRange(highlight = false) {
      const ranged = this._rangeToggle.checked;
      const count = this._lineStarts?.length || 0;
      const start = this._startLine.valueAsNumber;
      const end = this._endLine.valueAsNumber;
      const valid = count > 0 && Number.isInteger(start) && Number.isInteger(end) &&
        start >= 1 && end >= start && end <= count;
      const chips = this._contextChips();
      const full = chips.length >= maxAttachments;
      const duplicate = chips.some(chip => chip.contextItem.identifier === this._reference());
      this.shadowRoot.querySelector('#attachment-count').textContent =
        `${chips.length} of ${maxAttachments} attachments.${full ? ' Remove a chip to add another.' : ''}`;
      this._attachButton.disabled = this._select.disabled || !this._select.value ||
        (ranged && !valid) || (full && !duplicate);
      if (!ranged || !this._lineStarts) return;
      this._rangeStatus.textContent = !count ? 'This file has no lines to select.' : valid
        ? `Lines ${start}–${end} of ${count}. Select text in the preview or enter line numbers.`
        : `Enter a start and end line between 1 and ${count}, with the end at or after the start.`;
      if (valid && highlight) {
        this._preview.setSelectionRange(this._lineStarts[start - 1],
          this._lineStarts[end] ?? this._preview.value.length);
      }
    }

    _selectCode() {
      if (!this._lineStarts?.length) return;
      const {selectionStart: start, selectionEnd: end, value} = this._preview;
      const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
      const lineAt = offset => Math.min(this._lineStarts.length, value.slice(0, offset).split('\n').length);
      this._startLine.value = lineAt(start);
      this._endLine.value = lineAt(last);
      this._updateRange();
    }

    async _load(selectedFile) {
      const { _sha: sha, _key: key } = this;
      const changeNumber = this._change?._number;
      const generation = ++this._generation;
      this._fileMenu.open = false;
      this._fileMenu.replaceChildren();
      this._select.value = '';
      this._fileLabel.textContent = 'Choose a changed file…';
      this._select.disabled = true;
      this._attachButton.disabled = true;
      this._fileChanged();
      const status = this.shadowRoot.querySelector('#status');
      if (!changeNumber || !sha) {
        status.textContent = 'Load a patch set to attach code.';
        return;
      }
      status.textContent = 'Loading changed files…';
      try {
        const [files, modelInfo] = await Promise.all([
          this.plugin.restApi().get(`/changes/${changeNumber}/revisions/${sha}/files/`),
          this.plugin.restApi().get(
            `/changes/${changeNumber}/${this.plugin.getPluginName()}~ai-review-agent-model`
          ),
        ]);
        if (!this.isConnected || this._key !== key || generation !== this._generation) return;
        if (!reviewAi.agentUtils.canAiReview(modelInfo)) {
          status.textContent = 'ReviewAI is not allowed for this change.';
          return;
        }
        let count = 0;
        Object.entries(files || {}).sort(([a], [b]) => a.localeCompare(b)).forEach(([path, file]) => {
          if (path.startsWith('/') || file.status === 'D' || file.binary ||
              file.size > maxFileBytes ||
              (file.new_mode != null && (file.new_mode & 0o170000) !== 0o100000)) return;
          const item = document.createElement('md-menu-item');
          item.dataset.path = path;
          item.title = path;
          item.setAttribute('aria-label', path);
          const icon = document.createElement('md-icon');
          icon.slot = 'start';
          icon.textContent = 'description';
          const headline = document.createElement('span');
          headline.slot = 'headline';
          headline.textContent = path;
          item.append(icon, headline);
          item.addEventListener('click', () => {
            this._select.value = path;
            this._fileMenu.open = false;
            this._optionLabelKey = null;
            this._fileChanged();
            this._fileMenu.defaultFocus = 'first-item';
          });
          this._fileMenu.append(item);
          count++;
        });
        this._select.disabled = count === 0;
        this._optionLabelKey = null;
        const existing = selectedFile || this._contextChips()
          .map(chip => parseReference(chip.contextItem.identifier))
          .find(file => file?.change === changeNumber && file.revision === sha);
        this._select.value = existing?.path || '';
        this._fileChanged(existing);
        status.textContent = count
          ? 'Text files up to 64 KiB. Deleted and binary files are unavailable.'
          : 'No eligible changed text files in this patch set.';
        this._position();
        if (this._popover.matches(':popover-open')) this._select.focus();
      } catch (error) {
        if (this.isConnected && this._key === key && generation === this._generation) {
          status.textContent = error instanceof Error ? error.message : 'Could not load changed files.';
          this._position();
        }
      }
    }
  }

  reviewAi.codeContext = {
    typeId: fileType,
    maxAttachments,

    register(plugin) {
      if (!customElements.get('reviewai-code-context')) {
        customElements.define('reviewai-code-context', ReviewAiCodeContext);
      }
      plugin.registerCustomComponent('chat-panel', 'reviewai-code-context');
    },

    types() {
      return [{
        id: fileType,
        name: menuTitle,
        icon: 'description',
        regex: /reviewai-file:[1-9]\d*:[0-9a-f]{40}:[^\s#]+(?:#L[1-9]\d*-L[1-9]\d*)?/g,
        placeholder: 'reviewai-file:change:revision:path',
        parse: toContextItem,
      }];
    },

    selected(change, request) {
      const items = (request?.external_contexts || [])
        .filter(item => item.type_id === fileType && !item.reviewai_consumed);
      if (items.length > maxAttachments) {
        throw new Error(`Attach up to ${maxAttachments} files or ranges per message. Remove the extra attachments.`);
      }
      const unique = new Map();
      for (const item of items) {
        const file = parseReference(item.identifier);
        if (!file || file.change !== change._number) {
          throw new Error('The attached file does not belong to this change. Remove it and select it again.');
        }
        const attachment = {revision: file.revision, path: file.path};
        if (file.start_line) {
          attachment.start_line = file.start_line;
          attachment.end_line = file.end_line;
        }
        unique.set(JSON.stringify(attachment), attachment);
      }
      const attachments = Array.from(unique.values());
      snapshots.set(attachments, items);
      return attachments;
    },

    consume(change, attachments) {
      const items = attachments && snapshots.get(attachments);
      if (!items) return;
      views.forEach(view => {
        if (view._change?._number === change._number) items.forEach(item => view._removeItem(item));
      });
    },

    describe(attachments, response) {
      if (!attachments?.length) return response;
      const descriptions = attachments.map(file => {
        const path = file.path.replace(/([\\`*_{}[\]()<>])/g, '\\$1');
        const range = file.start_line ? `, lines ${file.start_line}–${file.end_line}` : '';
        return `${path} (${file.revision.slice(0, 8)}${range})`;
      });
      return `**Code context:** ${descriptions.join('; ')}\n\n${response || ''}`;
    },
  };
})(window);
