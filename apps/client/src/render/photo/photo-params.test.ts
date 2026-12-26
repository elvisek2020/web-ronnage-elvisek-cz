import { describe, expect, it } from 'vitest';
import { DEFAULT_RENDER_QUALITY } from '../render-quality';
import { applyQualityOverrides, parsePhotoParams, photoModeRequested } from './photo-params';
import { PHOTO_VIEWS } from './views';

describe('photo mode URL contract (M6.2)', () => {
  it('is off without debug=photo', () => {
    expect(photoModeRequested('?debug=render')).toBe(false);
    expect(parsePhotoParams('?view=lake_sunset')).toBeNull();
    expect(photoModeRequested('?debug=render,photo')).toBe(true);
  });

  it('uses a preset and lets parameters override it', () => {
    const params = parsePhotoParams('?debug=photo&view=lake_sunset&time=0.3&quality=high');
    expect(params).toMatchObject({
      view: 'lake_sunset',
      x: PHOTO_VIEWS.lake_sunset.x,
      look: 270,
      time: 0.3,
      quality: 'high',
      hud: false,
      ui: null,
      discover: 'all',
    });
  });

  it('clamps and falls back on bad values', () => {
    const params = parsePhotoParams('?debug=photo&tilt=0&dist=99999&weather=snow&figure=dance');
    expect(params?.view).toBe('custom');
    expect(params?.tilt).toBe(2);
    // M4.14: 90 = straight down.
    expect(parsePhotoParams('?debug=photo&tilt=90')?.tilt).toBe(90);
    expect(parsePhotoParams('?debug=photo&tilt=120')?.tilt).toBe(90);
    expect(params?.dist).toBe(900);
    expect(params?.weather).toBe('clear');
    expect(params?.figure).toBe('none');
  });

  it('opens the atlas for the atlas view', () => {
    expect(parsePhotoParams('?debug=photo&view=atlas')?.ui).toBe('atlas');
  });

  it('keeps the walkers of Kotvín on the spot, the old one walks on (M6.3)', () => {
    expect(parsePhotoParams('?debug=photo&view=kotvin_street')).toMatchObject({
      figure: 'walk',
      hold: true,
    });
    expect(parsePhotoParams('?debug=photo&view=kotvin_street&hold=0')?.hold).toBe(false);
    expect(parsePhotoParams('?debug=photo&view=road_walk')?.hold).toBe(false);
    expect(parsePhotoParams('?debug=photo&view=road_walk&hold=1')?.hold).toBe(true);
  });

  it('puts the people of the zone on the picture (M6)', () => {
    expect(parsePhotoParams('?debug=photo')).toMatchObject({ people: false, npc: null });
    expect(parsePhotoParams('?debug=photo&people=1')).toMatchObject({ people: true, npc: null });
    expect(parsePhotoParams('?debug=photo&npc=smith_radim&talk=1')).toMatchObject({
      people: true,
      npc: 'npc.smith_radim',
      talk: true,
    });
    expect(parsePhotoParams('?debug=photo&npc=../x')?.npc).toBeNull();
    expect(parsePhotoParams('?debug=photo&quest=wild_thyme&point=2')?.quest).toEqual({
      objectId: 'wild_thyme',
      point: 2,
    });
    expect(parsePhotoParams('?debug=photo&quest=../x')?.quest).toBeNull();
  });

  it('dresses the figure and puts people around it (M6.5)', () => {
    expect(parsePhotoParams('?debug=photo')).toMatchObject({
      figure: 'none',
      crowd: 0,
      foes: [],
      person: { classId: null, appearance: '', worn: null, weapon: '', offhand: '' },
    });
    const params = parsePhotoParams(
      '?debug=photo&class=rune_mage&worn=guild_cowl,,guild_leggings,../x&weapon=guild_staff' +
        '&body=slender&hair=long&hair_color=<b>',
    );
    // Whoever describes a person wants to see one.
    expect(params?.figure).toBe('idle');
    expect(params?.person).toEqual({
      classId: 'class.rune_mage',
      appearance: 'body=slender;hair=long',
      worn: 'guild_cowl,,guild_leggings,,',
      weapon: 'item.guild_staff',
      offhand: '',
    });
    expect(parsePhotoParams('?debug=photo&worn=&figure=run')).toMatchObject({
      figure: 'run',
      person: { worn: '' },
    });
    expect(parsePhotoParams('?debug=photo&class=warden&turn=180')?.turn).toBe(180);
    expect(parsePhotoParams('?debug=photo&crowd=50')).toMatchObject({ figure: 'idle', crowd: 50 });
    expect(parsePhotoParams('?debug=photo&crowd=9999')?.crowd).toBe(200);
    expect(parsePhotoParams('?debug=photo&foes=ash_stoker,<b>,ash_master')?.foes).toEqual([
      'mob.ash_stoker',
      'mob.ash_master',
    ]);
  });

  it('lights the fires of an event and lays its air over the place (R2.3)', () => {
    expect(parsePhotoParams('?debug=photo')).toMatchObject({ fires: [], air: null });
    const params = parsePhotoParams('?debug=photo&fires=801,655;x,3;806.5,660&cold=1&air=smoke');
    expect(params?.fires).toEqual([
      { x: 801, z: 655, burns: false },
      { x: 806.5, z: 660, burns: true },
    ]);
    expect(params?.air).toBe('smoke');
    expect(parsePhotoParams('?debug=photo&air=storm')?.air).toBeNull();
  });

  it('parses the awakening burst (W4)', () => {
    expect(parsePhotoParams('?debug=photo')?.awaken).toBeNull();
    expect(parsePhotoParams('?debug=photo&awaken=1.5')?.awaken).toBe(1.5);
    expect(parsePhotoParams('?debug=photo&awaken=99')?.awaken).toBe(3.6);
  });
});

describe('applyQualityOverrides (round 1 tuning aid)', () => {
  it('overrides known fields by type and ignores the rest', () => {
    const base = DEFAULT_RENDER_QUALITY;
    const out = applyQualityOverrides(
      base,
      '?debug=photo&qset=shadowMapSize:1024,shadows:false,postProcessing:fxaa,nope:1,fogFar:x',
    );
    expect(out.shadowMapSize).toBe(1024);
    expect(out.shadows).toBe(false);
    expect(out.postProcessing).toBe('fxaa');
    expect(out.fogFar).toBe(base.fogFar);
    expect(applyQualityOverrides(base, '?debug=photo')).toBe(base);
  });
});
