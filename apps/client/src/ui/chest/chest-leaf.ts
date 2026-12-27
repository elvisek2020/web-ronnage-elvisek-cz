/**
 * M6.5 (docs/modules/client-chest.md): the leaf of the window of the chests: the one picked thing and how much of it goes where, the
 * money of the shared chest, or a word of what to do. A page is built when the subject changes and then only updated, so the
 * fields keep their focus.
 */
import type { ItemCatalog, ItemCatalogEntry } from '@ronnage/content-schema';
import type { ChestDesk, ChestNote, ChestPage } from '../../chest/chest-desk';
import { halfOf } from '../../chest/chest-rules';
import type { Translate } from '../../i18n/translator';
import { isTouchMode } from '../../input/touch-mode';
import { rarityColor } from '../../inventory/loot-model';
import { gearSetOfItem, type WornGear } from '../../inventory/tooltip-model';
import { statDeltas, type Text } from '../../shop/shop-model';
import { renderGearSet } from '../inventory/gear-set-view';
import {
  bindShort,
  coin,
  h,
  itemSlot,
  leaf,
  lineIcon,
  metaLine,
  num,
  paper,
  primaryButton,
  questMark,
  scrollFade,
  setKids,
  setOff,
  setRarity,
  setText,
  textButton,
  type Kid,
} from '../ledger';

/** Money goes up and down by this much a press. */
const GOLD_STEP = 10;

export interface ChestLeafOptions {
  t: Translate;
  catalog: ItemCatalog;
  desk: ChestDesk;
  enterKey: string;
  /** The worn piece a thing would replace. */
  worn: (item: ItemCatalogEntry) => ItemCatalogEntry | null;
  /** R2.4: own class, the sets and what is worn now. */
  classId: string | null;
  gear: () => WornGear;
  act: () => void;
}

export interface ChestLeaf {
  readonly element: HTMLElement;
  readonly paper: HTMLElement | null;
  readonly primary: HTMLButtonElement | null;
  /** The field for the pieces or the money. */
  readonly input: HTMLInputElement | null;
  /** `+` and `−`. */
  step(by: -1 | 1): boolean;
  update(): void;
}

interface PageView {
  key: string;
  paper: HTMLElement;
  primary: HTMLButtonElement | null;
  input: HTMLInputElement | null;
  step: ((by: -1 | 1) => void) | null;
  update(page: ChestPage): void;
}

export function createChestLeaf(options: ChestLeafOptions): ChestLeaf {
  const { t, catalog, desk } = options;
  const element = h('div', 'shop-deal chest-deal');
  let view: PageView | null = null;

  const say = ({ key, params }: Text) => bindShort(t(key, params));

  /** The line above the buttons: the server's or the window's own words first, else what holds for this page. */
  function reasonLine(): {
    element: HTMLElement;
    set: (note: ChestNote | null, usual: Kid) => void;
  } {
    const line = h('p', 'deal-why chest-why', { role: 'status' });
    let shown = '';
    return {
      element: line,
      set(note, usual) {
        const text = note ? say(note.text) : '';
        const sign = note
          ? `${note.bad}:${text}`
          : `:${String(usual && (usual as Element).textContent)}`;
        if (sign === shown) return;
        shown = sign;
        line.classList.toggle('is-poor', note?.bad === true);
        if (note) setKids(line, lineIcon(note.bad ? 'lock' : 'person'), h('span', '', {}, text));
        else setKids(line, usual);
      },
    };
  }

  /** A number with − and + and buttons that fill it; the nodes stay, only values change. */
  function numberField(
    label: string,
    digits: number,
    set: (value: number) => void,
    step: (by: -1 | 1) => void,
  ) {
    const button = (key: string, sign: string, by: -1 | 1) => {
      const node = h('button', '', { type: 'button', 'aria-label': t(key) }, sign);
      node.addEventListener('click', () => {
        if (node.getAttribute('aria-disabled') !== 'true') step(by);
      });
      return node;
    };
    const less = button('ui.shop.qty_less', '−', -1);
    const more = button('ui.shop.qty_more', '+', 1);
    const input = h('input', '', {
      type: 'text',
      inputmode: 'numeric',
      autocomplete: 'off',
      maxlength: digits,
      'aria-label': label,
    });
    let typing = false;
    const read = () => Number.parseInt(input.value.replace(/\D/gu, ''), 10) || 0;
    input.addEventListener('input', () => {
      if (read() < 1 && input.value !== '') return;
      typing = true;
      set(read());
      typing = false;
    });
    input.addEventListener('change', () => set(read()));
    /** A finger puts the caret on either side of a 0, and 500 before it would be 5 000: while it writes, there is none. */
    const show = (value: number) => {
      const bare = value === 0 && isTouchMode() && document.activeElement === input;
      input.value = bare ? '' : String(value);
    };
    for (const type of ['focus', 'blur'] as const)
      input.addEventListener(type, () => {
        if (isTouchMode()) show(read());
      });
    const quick = h('div', 'deal-qty__quick');
    const group = h(
      'div',
      'deal-qty',
      { role: 'group', 'aria-label': label },
      h('div', 'deal-qty__step', {}, less, input, more),
      quick,
    );
    return {
      group,
      input,
      quick,
      update(value: number, least: number, most: number) {
        if (!typing) show(value);
        setOff(less, value <= least);
        setOff(more, value >= most);
      },
    };
  }

  /** A button that fills a number. */
  function fill(words: string, press: () => void): HTMLButtonElement {
    const node = h('button', '', { type: 'button' }, words);
    node.addEventListener('click', press);
    return node;
  }

  // --- pages ------------------------------------------------------------------------------------------------

  function emptyPage(): PageView {
    const why = reasonLine();
    const words = h('p');
    const hint = h('small');
    return {
      key: 'empty',
      paper: paper(
        'deal-paper chest-paper has-no-aim',
        h('div', 'rl-empty rl-empty--ink', {}, leaf(), words, hint),
        why.element,
      ),
      primary: null,
      input: null,
      step: null,
      update() {
        const bare = desk.things('chest').length === 0;
        setText(words, bindShort(t(bare ? 'ui.chest.empty_chest' : 'ui.chest.empty_pick')));
        setText(hint, bindShort(t('ui.chest.empty_hint')));
        why.set(desk.note, null);
      },
    };
  }

  function stats(item: ItemCatalogEntry): HTMLElement | null {
    const worn = options.worn(item);
    const lines = statDeltas(item, worn?.id === item.id ? null : worn);
    if (lines.length === 0) return null;
    const compared = worn !== null && worn.id !== item.id;
    return h(
      'table',
      'deal-stats chest-stats',
      {},
      compared &&
        h('caption', '', {}, t('ui.chest.compared', { item: bindShort(t(worn.nameKey)) })),
      h(
        'tbody',
        '',
        {},
        lines.map(({ stat, after, diff }) => {
          const unit = stat === 'atk_speed_pct' ? ' %' : '';
          const tone = !compared || diff === 0 ? '' : diff > 0 ? 'is-up' : 'is-down';
          return h(
            'tr',
            '',
            {},
            h('th', '', { scope: 'row' }, t(`ui.inventory.stat.${stat}`)),
            h('td', 'is-new', {}, `${num(after)}${unit}`),
            compared &&
              h(
                'td',
                `deal-delta ${tone}`.trimEnd(),
                {},
                diff === 0
                  ? '='
                  : [lineIcon(diff > 0 ? 'up' : 'down'), `${num(Math.abs(diff))}${unit}`],
              ),
          );
        }),
      ),
    );
  }

  function thingPage({ side, item, entry }: Extract<ChestPage, { kind: 'thing' }>): PageView {
    const main = primaryButton(options.enterKey, options.act);
    const why = reasonLine();
    const where = h('p', 'deal-kind');
    const field = numberField(
      t('ui.shop.qty'),
      4,
      (value) => desk.setQty(value),
      (by) => desk.setQty(desk.qty + by),
    );
    const all = fill(t('ui.chest.all'), () => desk.setQty(entryNow.max));
    const half = fill(t('ui.chest.half'), () => desk.setQty(halfOf(entryNow.qty)));
    field.quick.append(half, all);
    let entryNow = { qty: entry.qty, max: entry.qty };
    const type =
      item.slot === 'left_hand' ? 'ui.shop.type_off_hand' : `ui.inventory.type.${item.type}`;
    const meta = [
      t(`ui.inventory.rarity.${item.rarity}`),
      t(type),
      ...(item.reqLevel > 1 ? [t('ui.shop.deed_level', { level: item.reqLevel })] : []),
    ];
    const set = gearSetOfItem(item.id, options.classId, options.gear());
    const picture = h('div', 'chest-picture');
    const head = h(
      'div',
      'deal-item',
      {},
      picture,
      h(
        'div',
        '',
        {},
        h(
          'h3',
          `rl-ink-title ${item.rarity === 'common' ? '' : 'rl-ink-rarity'}`.trimEnd(),
          {},
          bindShort(t(item.nameKey)),
        ),
        h('p', 'deal-item__meta', {}, metaLine(meta)),
        item.use &&
          h(
            'p',
            'deal-item__use',
            {},
            t(`ui.inventory.use_${item.use.kind === 'restore_hp' ? 'hp' : 'mp'}`, {
              amount: item.use.amount,
            }),
          ),
      ),
    );
    setRarity(head, rarityColor(catalog, item.rarity));
    const scroll = h(
      'div',
      'deal-scroll',
      {},
      head,
      item.descriptionKey !== null && h('p', 'chest-text', {}, bindShort(t(item.descriptionKey))),
      stats(item),
      set && renderGearSet(set, t),
    );
    const fade = scrollFade(scroll);
    let drawn = 0;
    return {
      key: `${side}:${entry.instanceId}`,
      paper: paper(
        'deal-paper chest-paper',
        where,
        scroll,
        field.group,
        why.element,
        h('div', 'deal-actions', {}, main.element),
      ),
      primary: main.element,
      input: field.input,
      step: (by) => desk.setQty(desk.qty + by),
      update(page) {
        if (page.kind !== 'thing') return;
        const { max, blocked, quest, waits } = page;
        const put = side === 'bag';
        entryNow = { qty: page.entry.qty, max };
        if (drawn !== page.entry.qty) {
          drawn = page.entry.qty;
          setKids(picture, itemSlot(item, drawn, 'rl-slot--hero'));
        }
        setText(where, t(put ? `ui.chest.to_${desk.chest}` : 'ui.chest.to_bag'));
        field.group.hidden = max <= 1 || blocked !== null;
        field.update(desk.qty, 1, max);
        all.setAttribute('aria-pressed', String(desk.qty === max));
        half.setAttribute('aria-pressed', String(desk.qty === halfOf(page.entry.qty) && max > 1));
        // The rule stands over the chest; where the bag has taken its place, here.
        const usual =
          put && desk.rule && desk.tab === 'bag'
            ? [lineIcon('lock'), h('span', '', {}, say(desk.rule))]
            : put && quest !== null
              ? [questMark('side'), h('span', '', {}, t('ui.chest.quest_note'))]
              : null;
        why.set(desk.note, usual && h('span', 'chest-why__usual', {}, usual));
        if (waits) main.set({ text: t('ui.chest.saving'), busy: true });
        else if (blocked) main.set({ text: say(blocked), off: true });
        else {
          const verb = t(put ? 'ui.chest.put' : 'ui.chest.take');
          main.set({ text: page.entry.qty > 1 ? `${verb} ${num(desk.qty)}×` : verb });
        }
        fade();
      },
    };
  }

  function goldPage(): PageView {
    const main = primaryButton(options.enterKey, options.act);
    const second = textButton('ink', () => desk.moveGold('take'), t('ui.chest.take'));
    const why = reasonLine();
    const field = numberField(
      t('ui.chest.amount'),
      9,
      (value) => desk.setGold(value),
      (by) => desk.setGold(desk.gold + by * GOLD_STEP),
    );
    const purse = h('dd');
    const stored = h('dd');
    const fromPurse = fill(t('ui.chest.all'), () => desk.setGold(purseNow));
    const fromChest = fill(t('ui.chest.all'), () => desk.setGold(storedNow));
    let [purseNow, storedNow] = [0, 0];
    const row = (words: string, amount: HTMLElement, button: HTMLElement) =>
      h('div', '', {}, h('dt', '', {}, words), amount, h('dd', 'chest-sums__all', {}, button));
    return {
      key: 'gold',
      paper: paper(
        'deal-paper chest-paper chest-paper--gold has-no-aim',
        h('p', 'deal-kind', {}, t(catalog.currency.nameKey)),
        h(
          'div',
          'deal-scroll chest-money',
          {},
          itemSlot({ id: catalog.currency.id, icon: 'junk' }, 1, 'rl-slot--hero'),
          h(
            'dl',
            'chest-sums',
            {},
            row(t('ui.shop.in_purse'), purse, fromPurse),
            row(t('ui.chest.in_chest'), stored, fromChest),
          ),
        ),
        field.group,
        why.element,
        h('div', 'deal-actions', {}, main.element, second),
      ),
      primary: main.element,
      input: field.input,
      step: (by) => desk.setGold(desk.gold + by * GOLD_STEP),
      update(page) {
        if (page.kind !== 'gold') return;
        ({ purse: purseNow, stored: storedNow } = page);
        setKids(purse, num(purseNow), coin());
        setKids(stored, num(storedNow), coin());
        setOff(fromPurse, purseNow === 0);
        setOff(fromChest, storedNow === 0);
        const { gold } = desk;
        field.update(gold, 0, Math.max(purseNow, storedNow));
        why.set(desk.note, null);
        const none = gold === 0 ? { key: 'ui.chest.gold_none' } : null;
        const blocked = page.put ?? none;
        main.set({ text: blocked ? say(blocked) : t('ui.chest.put'), off: blocked !== null });
        setOff(second, page.take !== null || none !== null);
      },
    };
  }

  return {
    element,
    get paper() {
      return view?.paper ?? null;
    },
    get primary() {
      return view?.primary ?? null;
    },
    get input() {
      return view?.input ?? null;
    },
    step(by) {
      const run = view?.step;
      if (!run) return false;
      run(by);
      return true;
    },
    update() {
      const { page } = desk;
      const key = page.kind === 'thing' ? `${page.side}:${page.entry.instanceId}` : page.kind;
      if (view?.key !== key) {
        view =
          page.kind === 'thing' ? thingPage(page) : page.kind === 'gold' ? goldPage() : emptyPage();
        setKids(element, view.paper);
      }
      view.update(page);
    },
  };
}
