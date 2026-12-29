import { compileStyleObject, parseColorRecord, type WeltStyleObject } from "./wire.js";

export const enum StyleDependency {
  Appearance = 1,
  TextSize = 2,
  Parent = 4,
}

interface Context {
  readonly rtl?: boolean;
  readonly used?: (flag: StyleDependency) => void;
  readonly dark: boolean;
  readonly fontSize: number;
  readonly rootFontSize: number;
  readonly width?: number;
  readonly height?: number;
  readonly color: string | number;
  readonly onUnknown: (name: string) => void;
}

type Value = string | number;
type Parser = (value: Value, context: Context, name: string) => WeltStyleObject | undefined;

function number(s: string): number {
  return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s) ? Number(s) : NaN;
}

// Split at the outer level so a colour or a math function stays together.
function parts(s: string, separator = " "): string[] {
  const tokens: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i <= s.length; i++) {
    if (s[i] === "(" && ++depth > 6) return [];
    if (s[i] === ")" && --depth < 0) return [];
    if (depth === 0 && (i === s.length || s[i] === separator)) {
      const token = s.slice(start,i).trim();
      if (token) tokens.push(token);
      else if (separator !== " ") return [];
      start = i + 1;
    }
  }
  return depth === 0 ? tokens : [];
}

function length(value: Value, c: Context, name: string, depth = 0): number {
  if (typeof value === "number") return value;
  if (depth > 5) return NaN;
  const fn = /^(min|max|clamp)\(/.exec(value)?.[1];
  if (fn && value.endsWith(")")) {
    const args = parts(value.slice(fn.length+1,-1),",").map(v => length(v,c,name,depth+1));
    if (fn === "clamp") return args.length === 3 ? Math.max(args[0]!,Math.min(args[1]!,args[2]!)) : NaN;
    return fn === "min" ? Math.min(...args) : Math.max(...args);
  }
  const unit = /(px|rem|em|%)$/.exec(value)?.[0] ?? "";
  const n = number(value.slice(0,value.length-unit.length));
  if (unit === "rem" || unit === "em") c.used?.(StyleDependency.TextSize);
  if (unit === "em" || unit === "%") c.used?.(StyleDependency.Parent);
  if (unit === "rem") return n * c.rootFontSize;
  if (unit === "em") return n * c.fontSize;
  if (unit === "%") {
    const base = /height|top|bottom|vertical|translateY|rowGap/i.test(name) ? c.height : c.width;
    return n * (base ?? NaN) / 100;
  }
  return n;
}

function dimension(v: Value, c: Context, key: string): Value {
  if (v === "auto" && /^(margin|width|height|flexBasis|top|right|bottom|left)/.test(key)) return v;
  if (v === "none" && /^max/.test(key)) return v;
  if ((key === "width" || key === "height") && typeof v === "string" && v.endsWith("%") &&
      Number.isFinite(number(v.slice(0,-1)))) return v;
  return length(v,c,key);
}

const edges: Parser = (v,c,k) => {
  const values = parts(String(v));
  if (!values.length || values.length > 4) return;
  if (values.length === 1 && k !== "inset") return { [k]:dimension(v,c,k) };
  const [a,b=a,d=a,e=b] = values;
  const out: WeltStyleObject = {};
  ["Top","Right","Bottom","Left"].forEach((side,i) => {
    const key = k === "inset" ? side.toLowerCase() : k + side;
    out[key] = dimension([a,b,d,e][i]!,c,key);
  });
  return out;
};

function ratio(s: string, range = 1): number {
  return s.endsWith("%") ? number(s.slice(0,-1))*range/100 : number(s);
}

function angle(s: string): number {
  const unit = /(deg|turn|grad|rad)$/.exec(s)?.[0] ?? "";
  return number(s.slice(0,s.length-unit.length)) *
    (unit === "turn" ? 360 : unit === "rad" ? 180/Math.PI : unit === "grad" ? .9 : 1);
}

function gamma(n: number) {
  return n <= .0031308 ? 12.92*n : 1.055*n**(1/2.4)-.055;
}

// CSS keyword values from Chrome, excluding names already defined by the native palette.
const keywords: Record<string,string> = {
  aliceblue: "#f0f8ff", antiquewhite: "#faebd7", aqua: "#00ffff", aquamarine: "#7fffd4",
  azure: "#f0ffff", beige: "#f5f5dc", bisque: "#ffe4c4", blanchedalmond: "#ffebcd",
  blueviolet: "#8a2be2", brown: "#a52a2a", burlywood: "#deb887", cadetblue: "#5f9ea0",
  chartreuse: "#7fff00", chocolate: "#d2691e", coral: "#ff7f50", cornflowerblue: "#6495ed",
  cornsilk: "#fff8dc", crimson: "#dc143c", cyan: "#00ffff", darkblue: "#00008b",
  darkcyan: "#008b8b", darkgoldenrod: "#b8860b", darkgreen: "#006400", darkgrey: "#a9a9a9",
  darkkhaki: "#bdb76b", darkmagenta: "#8b008b", darkolivegreen: "#556b2f", darkorange: "#ff8c00",
  darkorchid: "#9932cc", darkred: "#8b0000", darksalmon: "#e9967a", darkseagreen: "#8fbc8f",
  darkslateblue: "#483d8b", darkslategray: "#2f4f4f", darkslategrey: "#2f4f4f", darkturquoise: "#00ced1",
  darkviolet: "#9400d3", deeppink: "#ff1493", deepskyblue: "#00bfff", dimgray: "#696969",
  dimgrey: "#696969", dodgerblue: "#1e90ff", firebrick: "#b22222", floralwhite: "#fffaf0",
  forestgreen: "#228b22", fuchsia: "#ff00ff", gainsboro: "#dcdcdc", ghostwhite: "#f8f8ff",
  gold: "#ffd700", goldenrod: "#daa520", greenyellow: "#adff2f", honeydew: "#f0fff0",
  hotpink: "#ff69b4", indianred: "#cd5c5c", indigo: "#4b0082", ivory: "#fffff0",
  khaki: "#f0e68c", lavender: "#e6e6fa", lavenderblush: "#fff0f5", lawngreen: "#7cfc00",
  lemonchiffon: "#fffacd", lightblue: "#add8e6", lightcoral: "#f08080", lightcyan: "#e0ffff",
  lightgoldenrodyellow: "#fafad2", lightgreen: "#90ee90", lightgrey: "#d3d3d3", lightpink: "#ffb6c1",
  lightsalmon: "#ffa07a", lightseagreen: "#20b2aa", lightskyblue: "#87cefa", lightslategray: "#778899",
  lightslategrey: "#778899", lightsteelblue: "#b0c4de", lightyellow: "#ffffe0", lime: "#00ff00",
  limegreen: "#32cd32", linen: "#faf0e6", magenta: "#ff00ff", maroon: "#800000",
  mediumaquamarine: "#66cdaa", mediumblue: "#0000cd", mediumorchid: "#ba55d3", mediumpurple: "#9370db",
  mediumseagreen: "#3cb371", mediumslateblue: "#7b68ee", mediumspringgreen: "#00fa9a", mediumturquoise: "#48d1cc",
  mediumvioletred: "#c71585", midnightblue: "#191970", mintcream: "#f5fffa", mistyrose: "#ffe4e1",
  moccasin: "#ffe4b5", navajowhite: "#ffdead", navy: "#000080", oldlace: "#fdf5e6",
  olive: "#808000", olivedrab: "#6b8e23", orangered: "#ff4500", orchid: "#da70d6",
  palegoldenrod: "#eee8aa", palegreen: "#98fb98", paleturquoise: "#afeeee", palevioletred: "#db7093",
  papayawhip: "#ffefd5", peachpuff: "#ffdab9", peru: "#cd853f", pink: "#ffc0cb",
  plum: "#dda0dd", powderblue: "#b0e0e6", rebeccapurple: "#663399", rosybrown: "#bc8f8f",
  royalblue: "#4169e1", saddlebrown: "#8b4513", salmon: "#fa8072", sandybrown: "#f4a460",
  seagreen: "#2e8b57", seashell: "#fff5ee", sienna: "#a0522d", silver: "#c0c0c0",
  skyblue: "#87ceeb", slateblue: "#6a5acd", slategray: "#708090", slategrey: "#708090",
  snow: "#fffafa", springgreen: "#00ff7f", steelblue: "#4682b4", tan: "#d2b48c",
  teal: "#008080", thistle: "#d8bfd8", tomato: "#ff6347", turquoise: "#40e0d0",
  violet: "#ee82ee", wheat: "#f5deb3", whitesmoke: "#f5f5f5", yellowgreen: "#9acd32",
};

function colour(value: Value, c: Context, depth = 0): Value | undefined {
  if (typeof value === "number") return value;
  if (depth > 5) return;
  const s = value.toLowerCase();
  if (s === "currentcolor") {
    c.used?.(StyleDependency.Appearance | StyleDependency.Parent);
    return c.color;
  }
  if (/^#[\da-f]{4}$/.test(s)) return "#" + [...s.slice(1)].map(ch=>ch+ch).join("");
  if (/^#[\da-f]{3}$|^#[\da-f]{6}$|^#[\da-f]{8}$/.test(s)) return value;
  if (/^[a-z]+$/.test(s) && !Object.hasOwn(Object.prototype,value) && parseColorRecord(43,value)) return value;
  if (Object.hasOwn(keywords,s)) return keywords[s];
  const idx = s.indexOf("(");
  if (idx < 1 || !s.endsWith(")")) return;
  const fn = s.slice(0,idx);
  const body = s.slice(idx+1,-1);
  if (fn === "light-dark") {
    c.used?.(StyleDependency.Appearance);
    const pair = parts(body,",");
    return pair.length === 2 ? colour(pair[c.dark ? 1 : 0]!,c,depth+1) : undefined;
  }
  const channels = body.trim().split(/[,\s/]+/);
  const space = fn === "color" ? channels.shift() : undefined;
  if (channels.length !== 3 && channels.length !== 4) return;
  const [x,y,z,alpha="1"] = channels as [string,string,string,string?];
  let rgb: number[];
  if (space === "srgb" || space === "srgb-linear") {
    rgb = [x,y,z].map(v=>ratio(v));
    if (space === "srgb-linear") rgb = rgb.map(gamma);
  } else if (fn === "rgb" || fn === "rgba") {
    rgb = [x,y,z].map(v=>ratio(v,255)/255);
  } else if (fn === "hsl" || fn === "hsla" || fn === "hwb") {
    const h = angle(x)/30, sat = ratio(y), l = ratio(z);
    if (!y.endsWith("%") || !z.endsWith("%")) return;
    rgb = [0,8,4].map(offset => {
      const k = ((offset+h)%12+12)%12;
      const t = Math.max(-1,Math.min(k-3,9-k,1));
      if (fn === "hwb") return sat+l >= 1 ? sat/(sat+l) : sat+(1-sat-l)*(1-t)/2;
      return l - sat*Math.min(l,1-l)*t;
    });
  } else if (fn === "oklch" || fn === "oklab") {
    const light = ratio(x), chroma = ratio(y,.4), radians = angle(z)*Math.PI/180;
    const a = fn === "oklab" ? chroma : chroma*Math.cos(radians);
    const b = fn === "oklab" ? ratio(z,.4) : chroma*Math.sin(radians);
    const l = (light+.3963377774*a+.2158037573*b)**3;
    const m = (light-.1055613458*a-.0638541728*b)**3;
    const short = (light-.0894841775*a-1.291485548*b)**3;
    rgb = [4.0767416621*l-3.3077115913*m+.2309699292*short,
      -1.2684380046*l+2.6097574011*m-.3413193965*short,
      -.0041960863*l-.7034186147*m+1.707614701*short].map(gamma);
  } else return;
  rgb.push(ratio(alpha));
  if (!rgb.every(Number.isFinite)) return;
  return "#" + rgb.map(n=>Math.round(Math.max(0,Math.min(1,n))*255).toString(16).padStart(2,"0")).join("");
}

const transform: Parser = (v,c) => {
  const out: WeltStyleObject = {};
  const functions = parts(String(v));
  if (!functions.length) return;
  for (const f of functions) {
    const i = f.indexOf("(");
    if (i < 1 || !f.endsWith(")")) return;
    const op = f.slice(0,i);
    const args = parts(f.slice(i+1,-1).replaceAll(","," "));
    if (!args.length || args.length > 2 || (args.length === 2 && op !== "scale" && op !== "translate")) return;
    const first = args[0]!;
    if (op === "rotate") out.rotateDeg = angle(first);
    else if (op === "translate" || op === "scale") {
      out[op+"X"] = length(first,c,op+"X");
      out[op+"Y"] = length(args[1] ?? (op === "scale" ? first : 0),c,op+"Y");
    } else if (/^(scale|translate)[XY]$/.test(op)) out[op] = length(first,c,op);
    else return;
  }
  return out;
};

const table: Record<string,Parser> = {
  margin: edges, padding: edges, inset: edges, transform,
  gap(v,c) {
    const p = parts(String(v));
    if (p.length === 1) return { gap:length(v,c,"gap") };
    if (p.length === 2) return {rowGap:length(p[0]!,c,"rowGap"),columnGap:length(p[1]!,c,"columnGap")};
  },
  flex(v,c) {
    if (v === "auto" || v === "none") return {flexGrow:v === "auto" ? 1 : 0,flexShrink:v === "auto" ? 1 : 0,flexBasis:"auto"};
    const p = parts(String(v));
    if (p.length === 1) return {flex:number(String(v))};
    if (p.length === 2 || p.length === 3) return {flexGrow:number(p[0]!),flexShrink:number(p[1]!),flexBasis:dimension(p[2] ?? 0,c,"flexBasis")};
  },
  borderStyle(v,c,k) {
    if (v === "none") return {borderWidth:0};
    if (v === "dashed" || v === "dotted") c.onUnknown(k);
    else if (v !== "solid") return;
    return {};
  },
  boxShadow(v,c) {
    if (v === "none") return {shadowOpacity:0};
    const list = parts(String(v),",");
    if (!list.length) return;
    let best, radius = -1, distance = 0, spread = false;
    for (const item of list) {
      const p = parts(item);
      if (p.includes("inset")) continue;
      let ink = colour(p[0]!,c);
      if (ink != null) p.shift();
      else {
        ink = colour(p[p.length-1]!,c);
        if (ink != null) p.pop();
      }
      if (p.length < 2 || p.length > 4) return;
      const [x=0,y=0,blur=0,grow=0] = p.map(n=>length(n,c,"shadowRadius"));
      if (![x,y,blur,grow].every(Number.isFinite) || blur < 0) return;
      const d = Math.abs(x)+Math.abs(y);
      if (blur > radius || (blur === radius && d > distance)) {
        best = {shadowColor:ink ?? colour("currentColor",c),shadowOpacity:1,shadowRadius:blur/2,shadowOffsetX:x,shadowOffsetY:y};
        radius = blur;
        distance = d;
        spread = grow !== 0;
      }
    }
    const skipped = list.length - Number(!!best);
    if (skipped || spread) c.onUnknown("boxShadow: "+skipped+" shadows omitted"+(spread?", spread ignored":""));
    return best ?? {shadowOpacity:0};
  },
  aspectRatio(v) {
    const p = String(v).split("/");
    const n = number(p[0]!.trim()) / number(p[1]?.trim() ?? "1");
    if (n > 0 && p.length <= 2) return {aspectRatio:n};
  },
  fontFamily(v) {
    const name = String(v).split(",")[0]!.trim();
    if (["system-ui","monospace","sans-serif","ui-monospace","system"].includes(name)) return {fontFamily:name};
  },
};
function names(list: string, parse: Parser) {
  for (const key of list.split(" ")) table[key] = parse;
}
names("border borderTop borderRight borderBottom borderLeft borderInlineStart borderInlineEnd borderBlockStart borderBlockEnd",(v,c,k)=>{
  const width = k.replace("BlockStart","Top").replace("BlockEnd","Bottom")
    .replace("InlineStart",c.rtl?"Right":"Left").replace("InlineEnd",c.rtl?"Left":"Right")+"Width";
  if (v === "none") return {[width]:0};
  const p = parts(String(v));
  if (p.length > 3 || !table.borderStyle!(p[1]!,c,k) || p[1] === "none") return;
  const color = colour(p[2] ?? "currentColor",c);
  if (color !== undefined) return {[width]:length(p[0]!,c,width),borderColor:color};
});
names("color backgroundColor borderColor shadowColor tintColor",(v,c,k)=>{
  const result = colour(v,c);
  if (result !== undefined) return {[k]:result};
});
names("width height minWidth minHeight maxWidth maxHeight top right bottom left flexBasis rowGap columnGap borderRadius borderWidth fontSize letterSpacing lineHeight shadowRadius translateX translateY",
  (v,c,k)=>({[k]:dimension(v,c,k)}));
for (const side of ["Top","Right","Bottom","Left","Horizontal","Vertical"]) {
  names("margin"+side+" padding"+side,(v,c,k)=>({[k]:dimension(v,c,k)}));
  if (side !== "Horizontal" && side !== "Vertical") names("border"+side+"Width",(v,c,k)=>({[k]:length(v,c,k)}));
}
for (const prefix of ["padding", "margin", "inset"]) {
  for (const edge of ["Start", "End"]) {
    table[prefix + "Inline" + edge] = (value, context) => {
      const side = (edge === "Start") !== context.rtl ? "Left" : "Right";
      const key = prefix === "inset" ? side.toLowerCase() : prefix + side;
      return { [key]: dimension(value, context, key) };
    };
  }
}
names("flexGrow flexShrink order zIndex opacity shadowOpacity scaleX scaleY rotateDeg",(v,c,k)=>({[k]:number(String(v))}));
names("display position flexDirection flexWrap justifyContent alignItems alignSelf alignContent overflow fontWeight textAlign",(v,c,k)=>{
  if (k === "textAlign" && (v === "start" || v === "end")) {
    return { textAlign: (v === "start") !== c.rtl ? "left" : "right" };
  }
  if (!Object.hasOwn(Object.prototype,String(v)) && compileStyleObject({[k]:v}).length) return {[k]:v};
});
for (const [key,allowed] of Object.entries({
  direction:["rtl","ltr"], boxSizing:["content-box","border-box"],fontStyle:["italic","normal"],
  textDecoration:["none","underline","line-through"],textDecorationLine:["none","underline","line-through"],
})) table[key] = v => allowed.includes(String(v)) ? {[key]:v} : undefined;

export function cssToNative(style: WeltStyleObject, context: Context): WeltStyleObject {
  const out: WeltStyleObject = {};
  const c = { ...context, rtl: style?.direction === "rtl" };
  function parse(key: string): WeltStyleObject | undefined {
    try {
      const raw = style[key];
      if (raw == null) return {};
      if (typeof raw !== "number" && (typeof raw !== "string" || raw.length > 1024)) return;
      const v = typeof raw === "string" ? raw.trim() : raw;
      if (v === "" || !Object.hasOwn(table,key)) return;
      const result = table[key]!(v,c,key);
      if (result && Object.values(result).every(n => typeof n !== "number" || Number.isFinite(Math.fround(n)))) {
        return result;
      }
    } catch {
      return;
    }
  }
  if (!style || typeof style !== "object") return out;
  // Resolve dependent units first, then emit properties in input order for native callers.
  const font = Object.hasOwn(style,"fontSize") ? parse("fontSize") : undefined;
  const ink = Object.hasOwn(style,"color") ? parse("color") : undefined;
  if (typeof font?.fontSize === "number") c.fontSize = font.fontSize;
  if (ink?.color != null) c.color = ink.color;
  for (const key of Object.keys(style)) {
    const result = key === "fontSize" ? font : key === "color" ? ink : parse(key);
    if (result?.borderColor != null && out.borderColor != null && result.borderColor !== out.borderColor) {
      context.onUnknown("borderColor");
      delete result.borderColor;
    }
    if (result) Object.assign(out,result);
    else context.onUnknown(key);
  }
  if (out.overflow === "hidden" && Number(out.shadowOpacity)>0) c.onUnknown("a clipped view shows no shadow on the phone");
  return out;
}
