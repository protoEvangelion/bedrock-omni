// Minimal fake of @minecraft/server-ui for the headless test suite.
export class ActionFormData {
  title() { return this; }
  body() { return this; }
  button() { return this; }
  async show() { return { canceled: true, selection: undefined, cancelationReason: "UserClosed" }; }
}

export class ModalFormData {
  title() { return this; }
  textField() { return this; }
  dropdown() { return this; }
  toggle() { return this; }
  slider() { return this; }
  async show() { return { canceled: true, formValues: [] }; }
}

export class MessageFormData {
  title() { return this; }
  body() { return this; }
  button1() { return this; }
  button2() { return this; }
  async show() { return { canceled: true, selection: undefined }; }
}

export class CustomForm {
  constructor() {}
  header() { return this; }
  label() { return this; }
  divider() { return this; }
  spacer() { return this; }
  button() { return this; }
  multiButtonRow() { return this; }
  dropdown() { return this; }
  toggle() { return this; }
  textField() { return this; }
  closeButton() { return this; }
  close() {}
  isShowing() { return false; }
  async show() { return "Closed"; }
}

