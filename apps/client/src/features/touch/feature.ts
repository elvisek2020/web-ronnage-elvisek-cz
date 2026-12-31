/**
 * Fingers in the world (docs/modules/client-touch.md): buttons for what a mouse and keys do. Its pieces are in `ui/touch`,
 * each in a file of its own. They are made only in the touch mode; when that comes in the middle of a visit, then.
 */
import { defineClientFeature } from '../../host/context';
import { whenTouch } from '../../input/touch-mode';
import { actionGrid } from '../../ui/touch/action-grid';
import { phoneDrawer } from '../../ui/touch/phone/drawer';
import { outerArc } from '../../ui/touch/phone/outer-arc';
import { playedMark } from '../../ui/touch/phone/played';
import type { TouchHooks, TouchPart } from '../../ui/touch/part';
import { skillButtons } from '../../ui/touch/skill-buttons';
import { slowOffer } from '../../ui/touch/slow-offer';
import { stanceRow } from '../../ui/touch/stance-row';
import { stick } from '../../ui/touch/stick';
import { wakeLock } from '../../ui/touch/wake-lock';

const PIECES: readonly TouchPart[] = [
  actionGrid,
  skillButtons,
  stanceRow,
  stick,
  wakeLock,
  slowOffer,
  // Only on a phone.
  outerArc,
  phoneDrawer,
  playedMark,
];

export const touchFeature = defineClientFeature({
  id: 'touch',
  after: ['answers', 'skills'],
  create(ctx) {
    let pieces: readonly TouchHooks[] = [];
    const giveUp = whenTouch(() => {
      pieces = PIECES.map((piece) => piece(ctx));
    });
    const each = (tell: (piece: TouchHooks) => void) => {
      for (const piece of pieces) tell(piece);
    };
    return {
      otherIntent: (kind) => each((piece) => piece.otherIntent?.(kind)),
      selfReady: () => each((piece) => piece.selfReady?.()),
      roomChanged: (connected) => each((piece) => piece.roomChanged?.(connected)),
      died: () => each((piece) => piece.died?.()),
      selfChanged: (self) => each((piece) => piece.selfChanged?.(self)),
      levelChanged: (level) => each((piece) => piece.levelChanged?.(level)),
      frame: (nowMs) => each((piece) => piece.frame?.(nowMs)),
      dispose() {
        giveUp();
        each((piece) => piece.dispose?.());
      },
    };
  },
});
