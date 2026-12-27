/**
 * Fewer pictures while nothing happens (docs/modules/client-shell.md „Klid“). The character and the camera stand, nobody in sight fights, no blow, mark or
 * cast was heard of and nobody touched anything: after a few seconds half as many pictures are enough. The first touch, key, blow or step
 * brings the full pace back with the very next call of the screen. Under the menu and beside a large window as many are enough at once,
 * but never in a fight. Nothing but the pace changes: everything counts by time, not by pictures.
 */
import { defineClientFeature } from '../../host/context';
import { worldCover } from '../../render/world-cover';
import { worldOccluded } from '../../render/world-occlusion';
import { renderQualityOf } from '../../settings';
import { easeFrames } from '../../util/frame-pace';
import { ENCOUNTERS } from '../encounters/public';
import { FIGHTS } from '../fights/public';
import { Calm } from './calm';
import { PACE } from './public';

export const calmFeature = defineClientFeature({
  // Nobody has to stand before it: it asks the fights only once the character is in the world.
  id: 'calm',
  create(ctx) {
    const { find, me, ready, settings, world } = ctx;
    const calm = new Calm();
    const now = () => performance.now();

    /** The menu or a panel lies above the world, or a large window beside the character. The atlas hides the world and moves itself. */
    const covered = () =>
      !worldOccluded() && (ctx.windows.largeOpen || (me.id !== null && !ready()));
    const setPace = (nowMs: number) => {
      const { calmAfterS, calmFps, coveredFps } = renderQualityOf(settings.get().graphics);
      const afterMs = calmAfterS * 1000;
      if (calm.quiet(nowMs, afterMs)) easeFrames(calmFps);
      else easeFrames(calm.peaceful(nowMs, afterMs) && covered() ? coveredFps : null);
    };
    /** The full pace from the next call of the screen on, if nothing covers the world. */
    const wake = () => {
      const nowMs = now();
      calm.stir(nowMs);
      setPace(nowMs);
    };
    let keptUntilMs = Number.NEGATIVE_INFINITY;
    ctx.provide(PACE, {
      keep(forMs) {
        keptUntilMs = Math.max(keptUntilMs, now() + forMs);
        wake();
      },
    });
    /** Something of a fight: the full pace, whatever is open. */
    const strike = () => {
      calm.strike(now());
      easeFrames(null);
    };
    let ends: readonly ((() => void) | undefined)[] | null = null;
    const listenToFights = () => {
      const marks = find(FIGHTS)?.marks;
      ends ??= [marks?.laid(strike), marks?.ended(strike), find(ENCOUNTERS)?.changed(strike)];
    };

    const LOOK = { capture: true, passive: true };
    const unlisten: (() => void)[] = [];
    /** In the capture phase of the window: it only looks, and hears also what a panel keeps for itself. */
    const listen = <K extends keyof WindowEventMap>(
      types: readonly K[],
      heard: (event: WindowEventMap[K]) => void,
    ) => {
      for (const type of types) {
        window.addEventListener(type, heard, LOOK);
        unlisten.push(() => window.removeEventListener(type, heard, LOOK));
      }
    };
    listen(['pointerdown'], ({ pointerId }) => {
      calm.press(`pointer ${pointerId}`, now());
      setPace(now());
    });
    listen(['pointerup', 'pointercancel'], ({ pointerId }) => {
      calm.release(`pointer ${pointerId}`, now());
      setPace(now());
    });
    listen(['pointermove', 'wheel'], wake);
    listen(['keydown'], ({ code }) => {
      calm.press(code, now());
      setPace(now());
    });
    listen(['keyup'], ({ code, key }) => {
      calm.release(code, now());
      // While Cmd is down macOS tells of no release.
      if (key === 'Meta') calm.releaseAll();
      setPace(now());
    });
    listen(['blur'], () => {
      calm.releaseAll();
      wake();
    });

    return {
      hears: { combat_events: strike, path: wake, died: strike },
      otherIntent: wake,
      selfReady() {
        listenToFights();
        wake();
      },
      roomChanged() {
        calm.forget(now());
        easeFrames(null);
      },
      selfChanged(self) {
        calm.self(self, now());
        if (self.moving) setPace(now());
      },
      bodyChanged(body) {
        if (calm.body(body)) strike();
      },
      bodyGone: (id) => calm.bodyGone(id),
      frame(nowMs) {
        const camera = world?.camera;
        if (camera) {
          const { position, quaternion } = camera;
          calm.cameraAt([...position.toArray(), ...quaternion.toArray()], nowMs);
        }
        const lies = (find(FIGHTS)?.marks.all(nowMs).length ?? 0) > 0;
        // The world is built picture by picture, so a loading screen is no rest.
        const building = worldCover() !== 'none';
        if (nowMs < keptUntilMs) calm.stir(nowMs);
        if (building || me.fighting || lies || find(ENCOUNTERS)?.own()) calm.strike(nowMs);
        setPace(nowMs);
      },
      dispose() {
        for (const stop of unlisten) stop();
        for (const end of ends ?? []) end?.();
        easeFrames(null);
      },
    };
  },
});
