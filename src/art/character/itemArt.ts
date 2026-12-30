import { clothInks } from './palettes.ts';
import type { WearArt } from './wear.ts';

/**
 * Original art for collectible clothing and equipment, keyed by catalog id.
 * Grids are hand drawn on the 32 by 32 figure. See docs/ART.md for the slots,
 * draw order, and the steps for adding an item.
 */
const LINEN = clothInks('#ebe5d6', ['v', 'w', 'W']);
const GOLD = { g: '#a8701f', G: '#dba437', Y: '#f7d978' };
const LEATHER = clothInks('#80552f', ['l', 'L', 'M']);
const STEEL = { x: '#6f7884', s: '#a7b0b8', S: '#e4e9ea' };

export const ITEM_ART: Record<string, WearArt> = {
  /* Headwear */
  'knit-cap': { hat: { hairCut: 10, inks: { ...clothInks('#c8553d'), ...LINEN }, grid: { x: 7, y: 0, rows: [
    '.......WWw........', '......WWwwv.......', '......Wwwwv.......', '.....tTvvtttu.....', '...tTTttttttttu...',
    '..tTTtuttuttuttu..', '..tTttuttuttuttuu.', '.tTtttuttuttutttu.', '.tTttuttuttuttuuu.', '.wWvwWvwWvwWvwWvv.', '.wWvwWvwWvwWvwWvv.'] } } },
  'explorer-hat': { hat: { hairCut: 10, inks: { ...clothInks('#8a7345'), b: '#4d3226', B: '#6d4934', f: '#2f6d72', F: '#5fb0a4' }, grid: { x: 4, y: 1, rows: [
    '..................F.....', '........tTTttt...FF.....', '......tTTttttttu.Ff.....', '.....tTTtuuttttuuFf.....', '.....tTTttttttttuf......', '.....tTttttttttuuf......',
    '.....bBBBBBBBBBbbf......', '...tTbBBBBBBBBBbbttu....', 'tTTTTTTttttttttttttttuuu', '.uttttttttttttttttttuuu.', '....uuuuuuuuuuuuuuuu....'] } } },
  'flower-crown': { hat: { hairCut: 0, inks: { l: '#3f7350', L: '#6da35c', p: '#e08d92', P: '#f7c3bd', w: '#f5efe0', y: '#e3a93c' }, grid: { x: 7, y: 5, rows: [
    '..P.........w.....', '.PyP.w..P..wyw.P..', 'LlPlwywPyPl.wlPyPL', 'lLlLlwLlPlLlLlLPll', '.ll.lLl.lLl.lLl.l.'] } } },
  'wizard-hat': { hat: { hairCut: 9, inks: { ...clothInks('#4d4a86'), ...GOLD }, grid: { x: 5, y: -4, rows: [
    '.............ttt......', '...........tTTttuu....', '..........tTTtuuuuu...', '.........tTTttu...u...', '.........tTtttu.......', '........tTTttttu......',
    '........tTtttttu......', '.......tTTtYttttu.....', '.......tTtYGYtttu.....', '......tTTttYtttttu....', '......tTtttttttttu....', '......gGGYYGGGGGGg....',
    '..tttTgGGYYGGGGGGgttt.', 'tTTTTTTttttttttttttuuu', '..uutttttttttttttuuu..'] } } },
  'gate-helm': { hat: { hairCut: 11, inks: { ...STEEL, ...GOLD, r: '#8b3230', R: '#c9553f' }, grid: { x: 7, y: 0, rows: [
    '........RRRr......', '......RRRrrrrr....', '.....RRrrr..rrr...', '....sSRrsssx.rr...', '...sSSrsssssxxr...', '..sSSsrssssssxx...', '.sSSssrsssssssxx..',
    '.sSsssrssssssssxx.', '.sSssssssssssssxx.', 'gGYYYGGGGGGGGGGGgg', 'sSs............sxx', 'sSs............sxx', 'sSs............sxx', 'sSs............sxx', '.sx............xx.'] } } },
  'straw-hat': { hat: { hairCut: 10, inks: { ...clothInks('#ddb45e'), r: '#a5433a', R: '#c9624c' }, grid: { x: 3, y: 3, rows: [
    '.........tTTTtttt.........', '.......tTTuttuttttu.......', '......tTTtttuttuttuu......', '......tTtuttttuttttu......', '......RRRRRRRRRRRrrr......', '...tTTrRRRRRRRRRRrrrttu...',
    'tTTTuTTtttuttttuttttuttuuu', '.tutttuttttuttttuttttuuuu.', '...uuuuuuuuuuuuuuuuuuuu...'] } } },
  'acorn-cap': { hat: { hairCut: 10, inks: { ...clothInks('#96683a'), k: '#5a3d27' }, grid: { x: 7, y: 0, rows: [
    '..........kk......', '.........kk.......', '........kk........', '.....tTTkktttu....', '...tTuTutututuuu..', '..tTutTututututuu.', '.tTuTutututututuu.',
    '.TuTutututututuuuu', 'tTutututututututuu', 'uTutututututututuu', '.uuuuuuuuuuuuuuuu.'] } } },

  /* Outfits */
  'meadow-tunic': {
    torso: { sleeve: { color: '#ebe5d6', length: 'long' }, inks: { ...clothInks('#5b8a4c'), ...LINEN, ...LEATHER, G: '#dba437' }, grid: { x: 11, y: 19, rows: [
      '.TwWwwvtt.', 'tTTwvvtttu', 'tTttwtttuu', 'tTtttttttu', 'lMMLGGLLLl', 'tTtttttttu'] } },
    skirt: { inks: { ...clothInks('#5b8a4c'), ...LINEN }, grid: { x: 10, y: 25, rows: ['.tTtuttuttu.', 'tTttuttuttuu', 'wWWwwwwwwwvv'] } },
    legs: { color: '#79543a', length: 'full' }, shoes: { color: '#5c3f2d', height: 'boot' } },
  'trail-outfit': {
    torso: { sleeve: { color: '#ebe5d6', length: 'long', cuff: '#80552f' }, inks: { ...clothInks('#a3532f'), ...LINEN, ...LEATHER, G: '#dba437' }, grid: { x: 11, y: 19, rows: [
      '.TWWwwvtu.', 'lMTWwvttuu', 'tlMtwvttuu', 'tTlMtuttuu', 'tTtlMuttuu', 'lMMLLGLLLl'] } },
    skirt: { inks: clothInks('#a3532f'), grid: { x: 10, y: 25, rows: ['.tTtt..ttuu.', 'tTtt....tuu.', 'uu........u.'] } },
    legs: { color: '#4f5a48', length: 'full' }, shoes: { color: '#5c3f2d', height: 'boot' } },
  'rain-jacket': {
    torso: { sleeve: { color: '#e0a92e', length: 'long', cuff: '#a8701f' }, inks: { ...clothInks('#e0a92e'), k: '#4c4d57' }, grid: { x: 10, y: 18, rows: [
      '..tTTttttuu.', '.TTTuuuutttu', '.tTTttuttttu', '.tTtttukttuu', '.tTttttuttuu', '.tTtttukttuu', '.tTuuttuuuuu', 'tTTttttuttuu', 'uuuuuuuuuuuu'] } },
    legs: { color: '#40566b', length: 'full' }, shoes: { color: '#ae4b3a', height: 'boot' } },
  'stargazer-robe': {
    torso: { sleeve: { color: '#3d4a86', length: 'long', cuff: '#dba437' }, inks: { ...clothInks('#3d4a86'), ...GOLD }, grid: { x: 11, y: 19, rows: [
      '.GtttttuG.', 'tTGttuGutu', 'tTtGGgtttu', 'tTttYttttu', 'tTttGttttu', 'gGGYYGGGgg'] } },
    skirt: { inks: { ...clothInks('#3d4a86'), ...GOLD }, grid: { x: 9, y: 25, rows: [
      '..tTtttutttu..', '.tTttttuttttu.', '.tTtYttutttuu.', 'tTttttuuttYtuu', 'tTtttttuttttuu', 'gGGGGGGGGGGGgg'] } },
    legs: { color: '#4c4d57', length: 'full' }, shoes: { color: '#4c3227', height: 'shoe' } },
  'workshop-overalls': {
    torso: { sleeve: { color: '#c9624c', length: 'long' }, inks: { ...clothInks('#47698a'), r: '#a5433a', R: '#c9624c', Q: '#df8a68', G: '#dba437' }, grid: { x: 11, y: 19, rows: [
      '.tQRRRRrt.', 'QtRRrRRtrr', 'QGTttttGrr', 'RtTttttutr', 'RtTuuuutur', 'tTttttttuu', 'tTttttttuu'] } },
    legs: { color: '#47698a', length: 'full' }, shoes: { color: '#6b4630', height: 'boot' } },
  'festival-dress': {
    torso: { sleeve: { color: '#ebe5d6', length: 'short' }, inks: { ...clothInks('#a83f4c'), ...LINEN, G: '#dba437' }, grid: { x: 11, y: 19, rows: [
      '.Wv....vw.', 'WTwwwvvtuv', 'tTtGttGttu', 'tTttGGtttu', 'tTtGttGttu', 'uTttttttuu'] } },
    skirt: { inks: { ...clothInks('#a83f4c'), ...LINEN, G: '#dba437' }, grid: { x: 9, y: 24, rows: [
      '..tTwWwwvttu..', '.tTwWwwwvvttu.', '.tTwWwwwwvttu.', 'tTttwwwwvtttuu', 'tGttGttGttGttu', 'uuuuuuuuuuuuuu'] } },
    legs: { color: '#ebe5d6', length: 'full' }, shoes: { color: '#6b4630', height: 'shoe' } },
  'warden-mail': {
    torso: { sleeve: { color: '#8c959e', length: 'long', cuff: '#80552f' }, inks: { ...clothInks('#39654c'), ...STEEL, ...GOLD, ...LINEN }, grid: { x: 11, y: 18, rows: [
      '.xsxsxsxs.', '.sxsxsxsx.', 'sTttttttux', 'sTttYYttux', 'sTtYGGYtux', 'sTttYYttux', 'gGGGYYGGgg'] } },
    skirt: { inks: { ...clothInks('#39654c'), ...STEEL }, grid: { x: 10, y: 25, rows: ['.sTtttttttx.', 'xsTttuttttxs', 'sxTttuttttsx'] } },
    legs: { color: '#6f7884', length: 'full' }, shoes: { color: '#8c959e', height: 'boot' } },
  'evening-coat': {
    torso: { sleeve: { color: '#4a4757', length: 'long', cuff: '#ebe5d6' }, inks: { ...clothInks('#4a4757'), ...LINEN, a: '#a8701f', A: '#d1902f', r: '#a5433a' }, grid: { x: 11, y: 19, rows: [
      '.TWWrrwvt.', 'tTTWrwvttu', 'tTTAwaattu', 'tTtAAaattu', 'tTtAAaattu', 'tTtAaaattu'] } },
    skirt: { inks: clothInks('#4a4757'), grid: { x: 10, y: 25, rows: ['.tTt....ttu.', 'tTtt....ttuu', 'tTt......tuu', 'uu........uu'] } },
    legs: { color: '#6c6473', length: 'full' }, shoes: { color: '#332b35', height: 'shoe' } },

  /* Cloaks */
  'moss-cloak': { cloak: { inks: { ...clothInks('#3c6b47'), ...GOLD },
    back: { x: 7, y: 19, rows: ['..tttttttttttttt..', '.tTttttttttttttuu.', '.tTttttttttttttuu.', '.tTttttttttttttuu.', 'tTtttttttttttttuuu', 'tTtttttttttttttuuu', 'tTtttutttttuttttuu', 'tTtttutttttuttttuu', 'tTttuutttttuutttuu', 'uTttu.uttttu.uttuu', '.uuu...uuuu...uuu.'] },
    front: { x: 9, y: 18, rows: ['.tTTTttttttuu.', 'tTTTttYYtttuuu', 'tTtu..GG..tuuu', 'Ttu........tuu', 'Tu..........tu'] } } },
  'ember-mantle': { cloak: { inks: { ...clothInks('#b4512f'), ...LINEN, ...GOLD },
    back: { x: 7, y: 19, rows: ['..tttttttttttttt..', '.tTttttttttttttuu.', '.tTttttttttttttuu.', '.tTttttttttttttuu.', 'tTtttttttttttttuuu', 'tTtttttttttttttuuu', 'tTtttuttttututttuu', 'tTtttuttttututttuu', 'gGGGGGGGGGGGGGGGgg', 'tTttuttttttuttttuu', 'uuuuuuuuuuuuuuuuuu'] },
    front: { x: 8, y: 17, rows: ['..wWw......wwv..', '.wWWWWwwwwwwwvv.', 'wWWwWWwWwwvwwwvv', '.vwwvvwYYvvwwvv.', '.Tt....GG....tu.', '.T............u.'] } } },

  /* Accessories */
  'amber-spectacles': { face: { inks: { ...GOLD, o: '#f0b94a', k: '#7a3f1c' }, grid: { x: 10, y: 11, rows: [
    '.GGGG..GGGG.', 'GYookGGYookG', 'GookoggookoG', 'Goooog.goooog', '.gggg...ggg.'].map((r) => r.slice(0, 12)) } } },
  'long-scarf': { neck: { inks: { ...clothInks('#c8553d'), ...LINEN }, grid: { x: 9, y: 17, rows: [
    '.tT........tu.', 'tTTttttttttuuu', 'uttTtttttttuu.', '.uuuttTuuu....', '....tTtu......', '....wWwv......', '....tTtu......', '....tTtu......', '....w.v.......'] } } },
  'tool-belt': { waist: { inks: { ...LEATHER, ...STEEL, G: '#dba437', r: '#ae4b3a' }, grid: { x: 10, y: 22, rows: [
    '.s......r...', '.S.....rr...', '.lMMLGGLLLl.', 'lMLl....lMLl', 'lLLl....lLLl', '.ll......ll.'] } } },
  'canvas-backpack': { pack: { inks: { ...clothInks('#7d8a4a'), ...LEATHER, b: '#c98c4a', B: '#e6b875', c: '#8f5a2c' },
    behind: { x: 7, y: 16, rows: ['.bBBBBBBBBBBBBBbc.', '.bBBBBBBBBBBBBBbc.', 'tTTttttttttttttuuu', 'tTtttttttttttttuuu', 'tTtttttttttttttuuu', 'tTtttttttttttttuuu', 'lTtttttttttttttuul', 'LTtttttttttttttuuL', 'tTtttttttttttttuuu', '.uuuuuuuuuuuuuuuu.'] },
    front: { x: 11, y: 19, rows: ['.M......L.', '.M......L.', '.M......L.', '.L......l.', '.l......l.'] } } },
  'courier-satchel': { pack: { inks: { ...LEATHER, G: '#dba437' },
    behind: { x: 0, y: 0, rows: [] },
    front: { x: 11, y: 19, rows: ['.M...........', '..M..........', '...M.........', '....L.MMMMLl.', '.....LMLLLLl.', '......LLGLll.', '......lLLLll.', '.......llll..'] } } },

  /* Held in the leading hand */
  'wooden-sword': { held: { inks: { b: '#8f6238', B: '#c08e54', W: '#e4bd80', r: '#7a3430', R: '#ae4b3a' }, grid: { x: -2, y: -13, rows: [
    '.W..', 'WBb.', 'WBb.', 'WBb.', 'WBb.', 'WBb.', 'WBb.', 'WBb.', 'WBb.', 'WBb.', 'WBb.', 'RRRr', '.b..', '.b..', '.R..'] } } },
  'walking-staff': { held: { inks: { b: '#6b4630', B: '#96683a', W: '#bf8f58', l: '#4d7f49', L: '#82b065' }, grid: { x: -3, y: -17, rows: [
    '.BBb..', 'BW.Bb.', 'B...b.', '...Bb.', '..WB..', '.LWb..', 'LLWb..', '.lWB..', '..WB..', '..WB..', '..WB..', '..WB..', '..WB..', '..WB..', '..WB..', '..WB..', '..WB..', '..Wb..', '..Wb..', '..Wb..', '..Wb..', '..Wb..', '..bb..'] } } },
  'fishing-rod': { held: { inks: { b: '#6b4630', B: '#a5753f', W: '#d6a561', q: '#d9d5c8', r: '#c8553d', R: '#f0ebdc', x: '#5d6672', s: '#a7b0b8' }, grid: { x: -8, y: -19, rows: [
    'Wq........', 'qW........', 'qWB.......', 'q.B.......', 'q.WB......', 'q..B......', 'q..WB.....', 'q...B.....', 'q...B.....', 'q...WB....', 'r....B....', 'R....B....', '.....WB...', '......B...', '......BB..', '.....sxB..', '.....ssB..', '......xBb.', '.......bb.', '.......bb.', '........b.', '........b.'] } } },
  'watering-can': { held: { inks: { ...clothInks('#4d8a86'), h: '#35615f' }, grid: { x: -5, y: -1, rows: [
    '....hh...', '...h..h..', 'T..tTtth.', '.T.tTttuh', '.tTtTttuh', '..tuTttu.', '...tTttu.', '....uuu..'] } } },

  /* Held in the other hand */
  'storm-lantern': { held: { inks: { ...GOLD, k: '#4c4046', K: '#6d5f63', o: '#f4b13d', O: '#fff0b0' }, grid: { x: -2, y: 0, rows: [
    '..kk..', '.k..k.', '.KKkk.', 'KoOOok', 'KoOOok', 'KooOok', '.KKkk.'] } } },
  'oak-shield': { held: { inks: { ...STEEL, b: '#6b4630', B: '#96683a', W: '#b98a52', ...GOLD }, grid: { x: -5, y: -6, rows: [
    '.sSSSSSSx.', 'sSWBBWBBxx', 'sWWBBWBBbx', 'sWBBYGBBbx', 'sWBYGGgBbx', 'sWBBGgBBbx', 'sWWBBWBBbx', '.sWBBWBbx.', '.sWBBWBbx.', '..sWBBbx..', '...sxxx...'] } } },
  'story-book': { held: { inks: { ...clothInks('#8b3a46'), ...LINEN, G: '#dba437' }, grid: { x: -4, y: -3, rows: [
    'wWWv.wwwv.', 'tWWWvwwwvu', 'tWvvvwvvvu', 'tWWWvwwwvu', 'tWvvvwvvvu', 'tTTTuttttu', '.uuu.uuuu.'] } } },
};
