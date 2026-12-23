/**
 * The application menu as a plain template (tested in node). There is deliberately no item that
 * closes the window, reloads the page under a usual shortcut or changes the page zoom: those keys
 * belong to the game (docs/modules/desktop.md).
 */

/**
 * @typedef {object} MenuActions
 * @property {() => void} about
 * @property {() => void} toggleFullScreen
 * @property {() => void} reload
 * @property {() => void} copyDiagnostics
 * @property {() => void} openInBrowser
 * @property {() => void} popup
 */

/**
 * @param {{ platform: string, texts: Record<string, string>, actions: MenuActions, devTools: boolean }} options
 * @returns {import('electron').MenuItemConstructorOptions[]}
 */
export function menuTemplate({ platform, texts, actions, devTools }) {
  const mac = platform === 'darwin';
  /** @type {import('electron').MenuItemConstructorOptions} */
  const separator = { type: 'separator' };
  /**
   * On Windows the page itself handles Ctrl+C and the others, the menu only shows them.
   * @param {import('electron').MenuItemConstructorOptions['role']} role @param {string} label
   * @param {string} accelerator
   */
  const edit = (role, label, accelerator) => ({
    role,
    label,
    accelerator,
    registerAccelerator: mac,
  });
  /** @type {import('electron').MenuItemConstructorOptions} */
  const about = { label: texts.about, click: actions.about };
  /** @type {import('electron').MenuItemConstructorOptions} */
  const quit = { role: 'quit', label: texts.quit, ...(mac ? { accelerator: 'Cmd+Q' } : {}) };

  return [
    mac
      ? {
          label: 'RonnAge',
          submenu: [
            about,
            separator,
            { role: 'hide', label: texts.hide },
            { role: 'hideOthers', label: texts.hideOthers },
            { role: 'unhide', label: texts.unhide },
            separator,
            quit,
          ],
        }
      : { label: texts.game, submenu: [quit] },
    {
      label: texts.edit,
      submenu: [
        edit('undo', texts.undo ?? '', 'CmdOrCtrl+Z'),
        edit('redo', texts.redo ?? '', mac ? 'Shift+Cmd+Z' : 'Ctrl+Y'),
        separator,
        edit('cut', texts.cut ?? '', 'CmdOrCtrl+X'),
        edit('copy', texts.copy ?? '', 'CmdOrCtrl+C'),
        edit('paste', texts.paste ?? '', 'CmdOrCtrl+V'),
        edit('selectAll', texts.selectAll ?? '', 'CmdOrCtrl+A'),
      ],
    },
    {
      label: texts.view,
      submenu: [
        {
          label: texts.fullScreen,
          accelerator: mac ? 'Ctrl+Cmd+F' : 'F11',
          click: actions.toggleFullScreen,
        },
        ...(mac
          ? [
              {
                label: `${texts.fullScreen} (F11)`,
                accelerator: 'F11',
                visible: false,
                acceleratorWorksWhenHidden: true,
                click: actions.toggleFullScreen,
              },
            ]
          : []),
        separator,
        {
          label: texts.reload,
          accelerator: mac ? 'Ctrl+Alt+Cmd+R' : 'Ctrl+Alt+Shift+R',
          click: actions.reload,
        },
        ...(devTools ? [{ role: /** @type {const} */ ('toggleDevTools') }] : []),
      ],
    },
    {
      label: texts.window,
      submenu: [
        { role: 'minimize', label: texts.minimize, ...(mac ? {} : { registerAccelerator: false }) },
      ],
    },
    {
      role: 'help',
      label: texts.help,
      submenu: [
        ...(mac ? [] : [about]),
        { label: texts.copyDiagnostics, click: actions.copyDiagnostics },
        { label: texts.openInBrowser, click: actions.openInBrowser },
        ...(mac
          ? []
          : [
              {
                label: texts.game,
                accelerator: 'Ctrl+Shift+M',
                visible: false,
                click: actions.popup,
              },
            ]),
      ],
    },
  ];
}

/**
 * The right button in a text field (login, chat, bug report); elsewhere it belongs to the game.
 * Not on selected text: macOS selects the word under a right click, so every label of the game
 * would open the menu.
 * @param {{ isEditable: boolean,
 *   editFlags: { canCut: boolean, canCopy: boolean, canPaste: boolean, canSelectAll: boolean } }} target
 * @param {Record<string, string>} texts
 * @returns {import('electron').MenuItemConstructorOptions[] | null}
 */
export function editMenuTemplate({ isEditable, editFlags }, texts) {
  if (!isEditable) return null;
  return [
    { role: 'cut', label: texts.cut, enabled: editFlags.canCut },
    { role: 'copy', label: texts.copy, enabled: editFlags.canCopy },
    { role: 'paste', label: texts.paste, enabled: editFlags.canPaste },
    { type: 'separator' },
    { role: 'selectAll', label: texts.selectAll, enabled: editFlags.canSelectAll },
  ];
}
