// Interactive @minecraft/server-ui mock: every show() registers a pending form
// that the browser renders; resolveForm() (called from the HTTP action route)
// settles the promise the addon script is awaiting.

export const uiState = {
  pending: null,
  nextId: 1,
  log: [],
};

function logLine(msg) {
  uiState.log.push({ t: new Date().toISOString().slice(11, 19), msg });
  if (uiState.log.length > 60) uiState.log.shift();
}

function startPending(pending) {
  pending.id = uiState.nextId++;
  uiState.pending = pending;
  logLine(`form#${pending.id} ${pending.kind} "${pending.title}"`);
  return new Promise((resolve) => {
    pending.resolve = (value) => {
      uiState.pending = null;
      logLine(`form#${pending.id} resolved ${JSON.stringify(value)}`);
      resolve(value);
    };
  });
}

export function serializePending() {
  const p = uiState.pending;
  if (!p) return null;
  if (p.kind === "action") {
    return {
      id: p.id,
      kind: "action",
      title: p.title,
      body: p.body,
      buttons: p.buttons,
    };
  }
  if (p.kind === "modal") {
    return {
      id: p.id,
      kind: "modal",
      title: p.title,
      fields: p.fields,
    };
  }
  if (p.kind === "custom") {
    return {
      id: p.id,
      kind: "custom",
      title: p.title,
      components: p.components,
      closeButton: p.closeButton,
    };
  }
  return null;
}

export function handleFormAction(payload) {
  const p = uiState.pending;
  if (!p) return { ok: false, error: "no pending form" };
  if (payload.type === "form_action" && p.kind === "action") {
    p.resolve({ canceled: false, selection: payload.index });
    return { ok: true };
  }
  if (payload.type === "form_cancel") {
    if (p.kind === "ModalFormData" || p.kind === "modal") p.resolve({ canceled: true, formValues: [] });
    else if (p.kind === "custom") p.resolve("Closed");
    else p.resolve({ canceled: true });
    return { ok: true };
  }
  if (payload.type === "form_modal" && p.kind === "modal") {
    p.resolve({ canceled: !!payload.canceled, formValues: payload.values ?? [] });
    return { ok: true };
  }
  if (payload.type === "form_custom_click" && p.kind === "custom") {
    const row = p.rows[payload.row];
    const btn = row?.[payload.col];
    if (!btn) return { ok: false, error: "no such button" };
    try {
      btn.onClick?.();
    } catch (e) {
      return { ok: false, error: String(e) };
    }
    return { ok: true };
  }
  return { ok: false, error: "unsupported action for " + p.kind };
}

export class ActionFormData {
  constructor() {
    this.titleText = "";
    this.bodyText = "";
    this.buttons = [];
  }
  title(t) {
    this.titleText = typeof t === "string" ? t : JSON.stringify(t);
    return this;
  }
  body(t) {
    this.bodyText = typeof t === "string" ? t : JSON.stringify(t);
    return this;
  }
  button(text, iconPath) {
    this.buttons.push({ text: typeof text === "string" ? text : JSON.stringify(text), iconPath });
    return this;
  }
  header(t) {
    this.buttons.push({ text: `[${t}]`, header: true });
    return this;
  }
  label(t) {
    this.bodyText += `\n${t}`;
    return this;
  }
  divider() {
    return this;
  }
  show() {
    return startPending({
      kind: "action",
      title: this.titleText,
      body: this.bodyText,
      buttons: this.buttons,
    });
  }
}

export class ModalFormData {
  constructor() {
    this.titleText = "";
    this.fields = [];
  }
  title(t) {
    this.titleText = t;
    return this;
  }
  textField(label, placeholder, defaultValue) {
    this.fields.push({ type: "textField", label, placeholder, defaultValue });
    return this;
  }
  dropdown(label, options, defaultValueIndex) {
    this.fields.push({ type: "dropdown", label, options, defaultValueIndex });
    return this;
  }
  toggle(label, defaultValue) {
    this.fields.push({ type: "toggle", label, defaultValue });
    return this;
  }
  slider(label, min, max, defaultValue) {
    this.fields.push({ type: "slider", label, min, max, defaultValue });
    return this;
  }
  header(t) {
    this.fields.push({ type: "header", text: t });
    return this;
  }
  label(t) {
    this.fields.push({ type: "label", text: t });
    return this;
  }
  divider() {
    return this;
  }
  submitButton() {
    return this;
  }
  show() {
    return startPending({ kind: "modal", title: this.titleText, fields: this.fields });
  }
}

export class CustomForm {
  constructor(player, title) {
    this.player = player;
    this.titleText = title;
    this.components = [];
    this.rows = [];
    this.closeButton = false;
    this._showing = false;
  }
  header(text) {
    this.components.push({ type: "header", text: since(text) });
    return this;
  }
  label(text) {
    this.components.push({ type: "label", text: since(text) });
    return this;
  }
  divider() {
    this.components.push({ type: "divider" });
    return this;
  }
  spacer() {
    this.components.push({ type: "spacer" });
    return this;
  }
  closeButton() {
    this.closeButton = true;
    return this;
  }
  button(label, onClick, options) {
    this.rows.push([{ label: since(label), onClick, options }]);
    this.components.push({ type: "row", buttons: [{ label: since(label), image: options?.imageDetails }], single: true });
    return this;
  }
  multiButtonRow(buttons) {
    if (!Array.isArray(buttons) || buttons.length === 0) {
      throw new Error("multiButtonRow expects a non-empty ButtonData[]");
    }
    if (buttons.length > 3) {
      throw new Error(`ContainerSizeOutOfBoundsError: Max Size: 3 (got ${buttons.length})`);
    }
    this.rows.push(buttons);
    this.components.push({
      type: "row",
      buttons: buttons.map((b) => ({ label: since(b.label), image: b.options?.imageDetails })),
    });
    return this;
  }
  dropdown(label, observable, options) {
    this.components.push({ type: "dropdown", label, options: options.map(since) });
    return this;
  }
  toggle(label, observable) {
    this.components.push({ type: "toggle", label });
    return this;
  }
  textField(label) {
    this.components.push({ type: "textField", label });
    return this;
  }
  slider(label) {
    this.components.push({ type: "slider", label });
    return this;
  }
  isShowing() {
    return this._showing;
  }
  close() {
    if (!this._showing) throw new Error("FormVisibilityError");
    const p = uiState.pending;
    if (p && p.form === this) {
      this._showing = false;
      p.resolve("Closed");
    }
  }
  show() {
    this._showing = true;
    const pending = {
      kind: "custom",
      form: this,
      title: this.titleText,
      components: this.components,
      rows: this.rows,
      closeButton: this.closeButton,
    };
    const promise = startPending(pending);
    return promise;
  }
}

function since(v) {
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export class MessageFormData {
  constructor() {
    this.titleText = "";
    this.bodyText = "";
    this.buttons = [];
  }
  title(t) {
    this.titleText = t;
    return this;
  }
  body(t) {
    this.bodyText = t;
    return this;
  }
  button1(t) {
    this.b1 = t;
    return this;
  }
  button2(t) {
    this.b2 = t;
    return this;
  }
  show() {
    return startPending({
      kind: "action",
      title: this.titleText,
      body: this.bodyText,
      buttons: [{ text: this.b1 }, { text: this.b2 }],
    });
  }
}
