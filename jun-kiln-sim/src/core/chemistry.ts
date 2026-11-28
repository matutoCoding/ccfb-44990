import type { OxideId, OxideInfo } from './types';

/** 钧釉常用氧化物常量：摩尔质量、角色、塞格式分组 */
export const OXIDES: Record<OxideId, OxideInfo> = {
  SiO2:   { id: 'SiO2',   name: '二氧化硅', molarMass: 60.08, role: 'acidic',     segerGroup: 'acid' },
  Al2O3:  { id: 'Al2O3',  name: '三氧化二铝', molarMass: 101.96, role: 'amphoteric', segerGroup: 'amph' },
  Fe2O3:  { id: 'Fe2O3',  name: '三氧化二铁', molarMass: 159.69, role: 'colorant',   segerGroup: 'flux' },
  CuO:    { id: 'CuO',    name: '氧化铜',   molarMass: 79.55, role: 'colorant',   segerGroup: 'flux' },
  TiO2:   { id: 'TiO2',   name: '二氧化钛', molarMass: 79.87, role: 'opacifier',  segerGroup: 'acid' },
  MnO:    { id: 'MnO',    name: '氧化锰',   molarMass: 70.94, role: 'colorant',   segerGroup: 'flux' },
  P2O5:   { id: 'P2O5',   name: '五氧化二磷', molarMass: 141.94, role: 'acidic',     segerGroup: 'acid' },
  CaO:    { id: 'CaO',    name: '氧化钙',   molarMass: 56.08, role: 'flux',       segerGroup: 'flux' },
  MgO:    { id: 'MgO',    name: '氧化镁',   molarMass: 40.30, role: 'flux',       segerGroup: 'flux' },
  K2O:    { id: 'K2O',    name: '氧化钾',   molarMass: 94.20, role: 'flux',       segerGroup: 'flux' },
  Na2O:   { id: 'Na2O',   name: '氧化钠',   molarMass: 61.98, role: 'flux',       segerGroup: 'flux' },
  ZnO:    { id: 'ZnO',    name: '氧化锌',   molarMass: 81.38, role: 'flux',       segerGroup: 'flux' },
  SnO2:   { id: 'SnO2',   name: '二氧化锡', molarMass: 150.71, role: 'opacifier',  segerGroup: 'acid' },
  CoO:    { id: 'CoO',    name: '氧化钴',   molarMass: 74.93, role: 'colorant',   segerGroup: 'flux' },
};

export const OXIDE_ORDER: OxideId[] = [
  'SiO2', 'Al2O3', 'Fe2O3', 'CuO', 'TiO2', 'MnO', 'P2O5',
  'CaO', 'MgO', 'K2O', 'Na2O', 'ZnO', 'SnO2', 'CoO',
];

/** 着色氧化物常用范围（wt%，钧釉经验区间），超出即提醒 */
export const COLORANT_RANGE: Record<string, { min: number; max: number; hardMax: number; label: string }> = {
  CuO:   { min: 0.1, max: 1.2, hardMax: 3.0, label: '氧化铜 CuO' },
  Fe2O3: { min: 0.5, max: 3.0, hardMax: 6.0, label: '氧化铁 Fe₂O₃' },
  CoO:   { min: 0.05, max: 0.8, hardMax: 2.0, label: '氧化钴 CoO' },
  MnO:   { min: 0.1, max: 1.5, hardMax: 4.0, label: '氧化锰 MnO' },
};

/** 典型钧釉塞格式控制区间（仅用于提醒，不做硬性拦截） */
export const SEGER_GUIDE = {
  silicaAlumina: { min: 7, max: 13, label: '硅铝摩尔比（钧釉常见 7~13）' },
};
