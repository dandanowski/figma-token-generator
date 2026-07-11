figma.showUI(__html__, { width: 560, height: 820, themeColors: true });

// themeColors: true makes Figma inject and auto-update the --figma-color-*
// CSS custom properties the UI reads, so DOM/CSS elements re-theme on their own.
// The curve editors also paint onto <canvas>, which doesn't repaint itself when
// those variables change, so relay the theme-change event for the UI to redraw them.
if (typeof figma.on === 'function') {
  try {
    figma.on('themechange', () => {
      figma.ui.postMessage({ type: 'theme-change' });
    });
  } catch (err) {
    // Older Figma versions may not support the 'themechange' event; DOM/CSS
    // theming via themeColors still works without it.
  }
}

function hexToRgbFloat(hex) {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) / 255;
  const g = parseInt(clean.substring(2, 4), 16) / 255;
  const b = parseInt(clean.substring(4, 6), 16) / 255;
  return { r, g, b };
}

function hexToRgba(hex, alpha) {
  const rgb = hexToRgbFloat(hex);
  return { r: rgb.r, g: rgb.g, b: rgb.b, a: alpha === undefined ? 1 : alpha };
}

async function loadCollections() {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  return collections.map((c) => ({
    id: c.id,
    name: c.name,
    modeId: c.modes[0] ? c.modes[0].modeId : null,
  }));
}

async function loadFontFamilies() {
  const fonts = await figma.listAvailableFontsAsync();
  const families = new Set(fonts.map((f) => f.fontName.family));
  return [...families].sort((a, b) => a.localeCompare(b));
}

async function checkVariableCollisions(collectionId, names) {
  const collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
  if (!collection) return [];
  const existingNames = new Set();
  for (const id of collection.variableIds) {
    const v = await figma.variables.getVariableByIdAsync(id);
    if (v) existingNames.add(v.name);
  }
  return names.filter((n) => existingNames.has(n));
}

async function checkEffectCollisions(names) {
  const styles = await figma.getLocalEffectStylesAsync();
  const existingNames = new Set(styles.map((s) => s.name));
  return names.filter((n) => existingNames.has(n));
}

async function exportVariables(msg) {
  let collection;
  let modeId;

  if (msg.destination === 'new') {
    collection = figma.variables.createVariableCollection(msg.newCollectionName || 'Primitive Tokens');
    modeId = collection.modes[0].modeId;
  } else {
    collection = await figma.variables.getVariableCollectionByIdAsync(msg.collectionId);
    if (!collection) {
      figma.ui.postMessage({ type: 'export-error', message: 'Selected collection no longer exists.' });
      return;
    }
    modeId = collection.modes[0].modeId;
  }

  const existingByName = new Map();
  for (const id of collection.variableIds) {
    const v = await figma.variables.getVariableByIdAsync(id);
    if (v) existingByName.set(v.name, v);
  }

  let created = 0;
  let updated = 0;

  for (const stop of msg.stops) {
    const existing = existingByName.get(stop.name);
    let value;
    if (stop.type === 'COLOR') value = hexToRgbFloat(stop.value);
    else value = stop.value;

    if (existing) {
      if (!msg.overwrite) continue;
      existing.setValueForMode(modeId, value);
      updated++;
    } else {
      const variable = figma.variables.createVariable(stop.name, collection, stop.type);
      variable.setValueForMode(modeId, value);
      created++;
    }
  }

  figma.ui.postMessage({
    type: 'export-complete',
    kind: 'variables',
    created,
    updated,
    collectionName: collection.name,
    collectionId: collection.id,
  });
}

async function exportEffects(msg) {
  const existingStyles = await figma.getLocalEffectStylesAsync();
  const existingByName = new Map(existingStyles.map((s) => [s.name, s]));

  let created = 0;
  let updated = 0;

  for (const level of msg.levels) {
    const effects = level.effects.map((e) => ({
      type: 'DROP_SHADOW',
      color: hexToRgba(e.color, e.opacity),
      offset: { x: e.x || 0, y: e.y },
      radius: e.blur,
      spread: e.spread,
      visible: true,
      blendMode: 'NORMAL',
    }));

    const existing = existingByName.get(level.name);
    if (existing) {
      if (!msg.overwrite) continue;
      existing.effects = effects;
      updated++;
    } else {
      const style = figma.createEffectStyle();
      style.name = level.name;
      style.effects = effects;
      created++;
    }
  }

  figma.ui.postMessage({
    type: 'export-complete',
    kind: 'effects',
    created,
    updated,
    collectionName: 'Effect Styles',
  });
}

// ============================================================
// Generate canvas: build reference/documentation nodes bound to
// the exported variables and effect styles.
// ============================================================

const LABEL_FILL = { type: 'SOLID', color: { r: 0.43, g: 0.43, b: 0.43 } };
const NEUTRAL_FILL = { type: 'SOLID', color: { r: 0.6, g: 0.6, b: 0.6 } };
const SPACING_TILE_HEIGHT = 16; // fixed height; width varies with the spacing value
const CARD_MARKER = 'primitiveDocFrame';
const LIBRARY_MARKER = 'primitiveLibraryFrame';

function findOrCreatePage(name) {
  let page = figma.root.children.find((p) => p.name === name);
  if (!page) {
    page = figma.createPage();
    page.name = name;
  }
  return page;
}

function makeAutoLayoutFrame(name, direction, gap) {
  const frame = figma.createFrame();
  frame.name = name;
  frame.layoutMode = direction;
  frame.itemSpacing = gap;
  frame.primaryAxisSizingMode = 'AUTO';
  frame.counterAxisSizingMode = 'AUTO';
  frame.fills = [];
  return frame;
}

function makeLabel(text) {
  const label = figma.createText();
  label.name = 'Label';
  label.fontSize = 10;
  label.fills = [LABEL_FILL];
  label.textAutoResize = 'WIDTH_AND_HEIGHT';
  label.characters = text;
  return label;
}

async function buildColorSwatchComponent() {
  const comp = figma.createComponent();
  comp.name = 'Color Swatch';
  comp.layoutMode = 'VERTICAL';
  comp.itemSpacing = 6;
  comp.primaryAxisSizingMode = 'AUTO';
  comp.counterAxisSizingMode = 'AUTO';
  comp.fills = [];
  const rect = figma.createRectangle();
  rect.name = 'Swatch';
  rect.resize(72, 56);
  rect.cornerRadius = 4;
  rect.fills = [NEUTRAL_FILL];
  comp.appendChild(rect);
  comp.appendChild(makeLabel('color/name/000'));
  return comp;
}

async function buildTypeSpecimenComponent() {
  const comp = figma.createComponent();
  comp.name = 'Type Specimen';
  comp.layoutMode = 'VERTICAL';
  comp.itemSpacing = 6;
  comp.primaryAxisSizingMode = 'AUTO';
  comp.counterAxisSizingMode = 'AUTO';
  comp.fills = [];
  const sample = figma.createText();
  sample.name = 'Sample';
  sample.textAutoResize = 'WIDTH_AND_HEIGHT';
  sample.characters = 'Aa';
  sample.fontSize = 24;
  comp.appendChild(sample);
  comp.appendChild(makeLabel('font-size/500'));
  return comp;
}

async function buildRadiusTileComponent() {
  const comp = figma.createComponent();
  comp.name = 'Radius Tile';
  comp.layoutMode = 'VERTICAL';
  comp.itemSpacing = 6;
  comp.primaryAxisSizingMode = 'AUTO';
  comp.counterAxisSizingMode = 'AUTO';
  comp.fills = [];
  const tile = figma.createRectangle();
  tile.name = 'Tile';
  tile.resize(56, 56);
  tile.fills = [NEUTRAL_FILL];
  comp.appendChild(tile);
  comp.appendChild(makeLabel('radius/0'));
  return comp;
}

async function buildElevationCardComponent() {
  const comp = figma.createComponent();
  comp.name = 'Elevation Card';
  comp.layoutMode = 'VERTICAL';
  comp.itemSpacing = 8;
  comp.primaryAxisSizingMode = 'AUTO';
  comp.counterAxisSizingMode = 'AUTO';
  comp.fills = [];
  const card = figma.createRectangle();
  card.name = 'Card';
  card.resize(64, 64);
  card.cornerRadius = 8;
  card.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  comp.appendChild(card);
  comp.appendChild(makeLabel('elevation/0'));
  return comp;
}

// Master components live inside a single labelled frame on the same page as
// the documentation layout (Figma still requires a real ComponentNode to
// exist before createInstance() can be called — this just keeps it in one
// place instead of a separate hidden page). Reused across runs: found by
// plugin-data marker so components created in a prior run aren't rebuilt or
// duplicated, which would orphan existing instances' bindings.
function findOrCreateLibraryFrame(page) {
  const existing = page.findOne((n) => n.getPluginData(LIBRARY_MARKER) === 'true');
  if (existing) {
    return { outer: existing, row: existing.findOne((n) => n.name === 'Components Row') };
  }

  const outer = figma.createFrame();
  outer.name = 'Component Library — do not delete';
  outer.setPluginData(LIBRARY_MARKER, 'true');
  outer.layoutMode = 'VERTICAL';
  outer.itemSpacing = 12;
  outer.primaryAxisSizingMode = 'AUTO';
  outer.counterAxisSizingMode = 'AUTO';
  outer.paddingTop = 24; outer.paddingBottom = 24; outer.paddingLeft = 24; outer.paddingRight = 24;
  outer.fills = [{ type: 'SOLID', color: { r: 0.94, g: 0.94, b: 0.94 } }];
  outer.strokes = [{ type: 'SOLID', color: { r: 0.8, g: 0.8, b: 0.8 } }];
  outer.strokeWeight = 1;
  outer.dashPattern = [4, 4];

  const heading = figma.createText();
  heading.name = 'Library Heading';
  heading.textAutoResize = 'WIDTH_AND_HEIGHT';
  heading.fontSize = 12;
  heading.characters = 'Component Library — source components for the instances above. Do not delete.';
  outer.appendChild(heading);

  const row = figma.createFrame();
  row.name = 'Components Row';
  row.layoutMode = 'HORIZONTAL';
  row.itemSpacing = 40;
  row.primaryAxisSizingMode = 'AUTO';
  row.counterAxisSizingMode = 'AUTO';
  row.fills = [];
  outer.appendChild(row);

  page.appendChild(outer);
  return { outer, row };
}

async function findOrCreateComponent(container, name, builderFn) {
  const existing = container.findOne((n) => n.type === 'COMPONENT' && n.name === name);
  if (existing) return existing;
  const comp = await builderFn();
  container.appendChild(comp);
  return comp;
}

function instantiateColorSwatch(master, variablesByName, stop) {
  const instance = master.createInstance();
  const rect = instance.findOne((n) => n.name === 'Swatch');
  const label = instance.findOne((n) => n.name === 'Label');
  label.characters = stop.label;
  const rgb = hexToRgbFloat(stop.hex || '#CCCCCC');
  const variable = variablesByName.get(stop.varName);
  if (variable) {
    const alias = figma.variables.createVariableAlias(variable);
    rect.fills = [{ type: 'SOLID', color: rgb, boundVariables: { color: alias } }];
  } else {
    rect.fills = [{ type: 'SOLID', color: rgb }];
  }
  return instance;
}

function instantiateTypeSpecimen(master, variablesByName, item) {
  const instance = master.createInstance();
  const sample = instance.findOne((n) => n.name === 'Sample');
  const label = instance.findOne((n) => n.name === 'Label');
  label.characters = item.label;
  const sizeVar = variablesByName.get(item.sizeVarName);
  if (sizeVar) sample.setRangeBoundVariable(0, sample.characters.length, 'fontSize', sizeVar);
  else if (item.sizeValue) sample.fontSize = item.sizeValue;

  // Figma's TextNode lineHeight is a tagged { unit, value } object, never a
  // bare number. Our line-height tokens are stored as unitless ratios
  // (e.g. 1.5) or raw px, depending on the unit toggle in the Line Height tab.
  if (typeof item.lineHeightValue === 'number') {
    if (item.lineHeightUnit === 'px') {
      sample.lineHeight = { unit: 'PIXELS', value: item.lineHeightValue };
      const lhVar = item.lineHeightVarName ? variablesByName.get(item.lineHeightVarName) : null;
      if (lhVar) sample.setRangeBoundVariable(0, sample.characters.length, 'lineHeight', lhVar);
    } else {
      // Unitless ratio: convert to percent for display. Figma has no way to
      // bind a FLOAT variable as PERCENT lineHeight — binding here would make
      // it reinterpret the raw ratio (e.g. 1.5) as 1.5 *pixels*, so this stays
      // an unbound literal value rather than reintroducing that bug.
      sample.lineHeight = { unit: 'PERCENT', value: item.lineHeightValue * 100 };
    }
  }
  return instance;
}

// Spacing tiles are plain, unbound nodes rather than component instances.
// Binding a FLOAT variable to a rectangle's `width` inside an auto-layout
// tree turned out to be unreliable in practice — Figma's auto-layout sizing
// modes could silently override or ignore the bound/resized dimension. A
// bare rectangle with a hard pixel width, positioned with explicit x/y
// instead of auto-layout, has nothing to fight with and always renders the
// value we set.
function createSpacingTile(item) {
  const width = Math.max(1, item.value); // the dimension that varies
  const height = SPACING_TILE_HEIGHT;    // always constant

  const rect = figma.createRectangle();
  rect.name = 'Bar';
  rect.resize(width, height);
  rect.fills = [{ type: 'SOLID', color: { r: 0.6, g: 0.6, b: 0.6 }, opacity: 1 }];
  rect.x = 0;
  rect.y = 0;

  const label = makeLabel(item.varName + ' — ' + item.value + 'px');
  label.x = 0;
  label.y = height + 6;

  const frame = figma.createFrame();
  frame.name = 'Spacing Tile ' + item.label;
  frame.fills = [];
  frame.appendChild(rect);
  frame.appendChild(label);
  frame.resize(Math.max(rect.width, label.width), height + 6 + label.height);

  return frame;
}

function instantiateRadiusTile(master, variablesByName, item) {
  const instance = master.createInstance();
  const tile = instance.findOne((n) => n.name === 'Tile');
  const label = instance.findOne((n) => n.name === 'Label');
  label.characters = item.label;
  tile.cornerRadius = Math.max(0, item.value);
  const variable = variablesByName.get(item.varName);
  if (variable) tile.setBoundVariable('cornerRadius', variable);
  return instance;
}

async function instantiateElevationCard(master, effectByName, item) {
  const instance = master.createInstance();
  const card = instance.findOne((n) => n.name === 'Card');
  const label = instance.findOne((n) => n.name === 'Label');
  label.characters = item.name;
  const style = effectByName.get(item.name);
  // documentAccess: dynamic-page requires the async setter for style
  // assignment; the synchronous `card.effectStyleId = style.id` throws.
  if (style) await card.setEffectStyleIdAsync(style.id);
  return instance;
}

// Stops/levels are labelled with strings ("0", "100", "1000", "full", ...).
// Sorting those as strings puts "1000" before "200" — always sort by the
// numeric value instead. Non-numeric labels (e.g. radius "full") sort last.
function numericLabelValue(label) {
  const n = Number(String(label).split('/').pop());
  return Number.isNaN(n) ? Infinity : n;
}

function sortByNumericLabel(list, keyFn) {
  return list.slice().sort((a, b) => numericLabelValue(keyFn(a)) - numericLabelValue(keyFn(b)));
}

function floatRgbToHex(c) {
  if (!c || typeof c.r !== 'number') return '#CCCCCC';
  const h = (n) => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, '0');
  return '#' + h(c.r) + h(c.g) + h(c.b);
}

function resolveVariableValue(variable, modeId, variablesById, depth) {
  const raw = variable.valuesByMode[modeId];
  if (raw && typeof raw === 'object' && raw.type === 'VARIABLE_ALIAS' && (depth || 0) < 5) {
    const aliased = variablesById.get(raw.id);
    if (aliased) return resolveVariableValue(aliased, modeId, variablesById, (depth || 0) + 1);
  }
  return raw;
}

// Flow 2: read an arbitrary local collection (not necessarily one this plugin
// created) and group its variables by naming convention into the same shape
// generateCanvas() already understands — color/<ramp>/<stop>, font/font-size/<stop>,
// font/line-height/<stop>, spacing/<stop>, radius/<stop> — plus any local effect
// styles named elevation/<level> for the elevation row.
async function inspectCollectionForCanvas(collectionId) {
  const collection = await figma.variables.getVariableCollectionByIdAsync(collectionId);
  if (!collection) return null;
  const modeId = collection.modes[0].modeId;

  const variables = [];
  const variablesById = new Map();
  for (const id of collection.variableIds) {
    const v = await figma.variables.getVariableByIdAsync(id);
    if (v) { variables.push(v); variablesById.set(v.id, v); }
  }

  const colorRampsMap = new Map();
  const fontSizeMap = new Map();
  const lineHeightMap = new Map();
  const spacing = [];
  const radius = [];

  variables.forEach((v) => {
    const parts = v.name.split('/');
    const value = resolveVariableValue(v, modeId, variablesById, 0);

    if (v.resolvedType === 'COLOR' && parts[0] === 'color' && parts.length >= 3) {
      const rampName = parts[1];
      const stopLabel = parts.slice(2).join('/');
      if (!colorRampsMap.has(rampName)) colorRampsMap.set(rampName, []);
      colorRampsMap.get(rampName).push({ label: stopLabel, varName: v.name, hex: floatRgbToHex(value) });
    } else if (v.resolvedType === 'FLOAT' && parts[0] === 'font' && parts[1] === 'font-size' && parts[2]) {
      fontSizeMap.set(parts[2], { varName: v.name, value: typeof value === 'number' ? value : 16 });
    } else if (v.resolvedType === 'FLOAT' && parts[0] === 'font' && parts[1] === 'line-height' && parts[2]) {
      lineHeightMap.set(parts[2], { varName: v.name, value: typeof value === 'number' ? value : null });
    } else if (v.resolvedType === 'FLOAT' && parts[0] === 'spacing' && parts[1]) {
      spacing.push({ label: parts[1], varName: v.name, value: typeof value === 'number' ? value : 0 });
    } else if (v.resolvedType === 'FLOAT' && parts[0] === 'radius' && parts[1]) {
      radius.push({ label: parts[1], varName: v.name, value: typeof value === 'number' ? value : 0 });
    }
  });

  const colorRamps = Array.from(colorRampsMap.entries()).map(([name, stops]) => ({
    name,
    stops: sortByNumericLabel(stops, (s) => s.label),
  }));
  const sortedSpacing = sortByNumericLabel(spacing, (s) => s.label);
  const sortedRadius = sortByNumericLabel(radius, (s) => s.label);

  const sizeLabels = Array.from(fontSizeMap.keys()).sort((a, b) => numericLabelValue(a) - numericLabelValue(b));
  const typographyItems = sizeLabels.map((label) => {
    const lh = lineHeightMap.get(label);
    // We're reading an arbitrary collection with no unit metadata attached to
    // a FLOAT variable — infer ratio vs. pixels from magnitude. Real line-height
    // ratios sit roughly in 1-4; anything larger is almost certainly already px.
    const lhUnit = lh && typeof lh.value === 'number' && lh.value <= 4 ? 'ratio' : 'px';
    return {
      label,
      sizeVarName: fontSizeMap.get(label).varName,
      sizeValue: fontSizeMap.get(label).value,
      lineHeightVarName: lh ? lh.varName : null,
      lineHeightValue: lh ? lh.value : null,
      lineHeightUnit: lhUnit,
    };
  });

  const effectStyles = await figma.getLocalEffectStylesAsync();
  const elevation = effectStyles
    .filter((s) => /^elevation\//.test(s.name))
    .map((s) => ({ name: s.name, level: parseInt(s.name.split('/')[1], 10) || 0 }))
    .sort((a, b) => a.level - b.level);

  return {
    collectionId,
    color: { ramps: colorRamps },
    typography: { items: typographyItems },
    spacing: sortedSpacing,
    radius: sortedRadius,
    elevation,
  };
}

function canvasPayloadNeedsCollection(msg) {
  return (msg.color && msg.color.ramps && msg.color.ramps.length)
    || (msg.typography && msg.typography.items && msg.typography.items.length)
    || (msg.spacing && msg.spacing.length)
    || (msg.radius && msg.radius.length);
}

async function generateCanvas(msg) {
  if (typeof figma.loadAllPagesAsync === 'function') await figma.loadAllPagesAsync();

  const variablesByName = new Map();
  if (msg.collectionId) {
    const collection = await figma.variables.getVariableCollectionByIdAsync(msg.collectionId);
    if (!collection) {
      if (canvasPayloadNeedsCollection(msg)) {
        figma.ui.postMessage({ type: 'canvas-error', message: 'Selected collection no longer exists. Export variables first.' });
        return;
      }
    } else {
      for (const id of collection.variableIds) {
        const v = await figma.variables.getVariableByIdAsync(id);
        if (v) variablesByName.set(v.name, v);
      }
    }
  } else if (canvasPayloadNeedsCollection(msg)) {
    figma.ui.postMessage({ type: 'canvas-error', message: 'No variable collection to bind to. Export variables first.' });
    return;
  }

  const effectStyles = await figma.getLocalEffectStylesAsync();
  const effectByName = new Map(effectStyles.map((s) => [s.name, s]));

  try {
    await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
  } catch (err) {
    figma.ui.postMessage({ type: 'canvas-error', message: 'Could not load the default font (Inter). ' + (err && err.message ? err.message : '') });
    return;
  }

  const docPage = findOrCreatePage('Primitives');

  const { outer: libraryFrame, row: libraryRow } = findOrCreateLibraryFrame(docPage);
  const masters = {
    color: await findOrCreateComponent(libraryRow, 'Color Swatch', buildColorSwatchComponent),
    typography: await findOrCreateComponent(libraryRow, 'Type Specimen', buildTypeSpecimenComponent),
    radius: await findOrCreateComponent(libraryRow, 'Radius Tile', buildRadiusTileComponent),
    elevation: await findOrCreateComponent(libraryRow, 'Elevation Card', buildElevationCardComponent),
  };

  const oldFrame = docPage.findOne((n) => n.getPluginData(CARD_MARKER) === 'true');
  if (oldFrame) oldFrame.remove();

  const sectionGap = msg.sectionGap || (msg.spacing && msg.spacing.length ? msg.spacing[msg.spacing.length - 1].value : 48);
  const root = figma.createFrame();
  root.name = 'Primitives — Generated';
  root.setPluginData(CARD_MARKER, 'true');
  root.layoutMode = 'VERTICAL';
  root.itemSpacing = sectionGap;
  root.paddingTop = 40; root.paddingBottom = 40; root.paddingLeft = 40; root.paddingRight = 40;
  root.primaryAxisSizingMode = 'AUTO';
  root.counterAxisSizingMode = 'AUTO';
  root.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  docPage.appendChild(root);

  if (msg.color && msg.color.ramps && msg.color.ramps.length) {
    const section = makeAutoLayoutFrame('Color', 'VERTICAL', 16);
    section.appendChild(makeSectionHeading('Color'));
    msg.color.ramps.forEach((ramp) => {
      const rampGroup = makeAutoLayoutFrame(ramp.name, 'VERTICAL', 6);
      rampGroup.appendChild(makeLabel(ramp.name));
      const row = makeAutoLayoutFrame('Row', 'HORIZONTAL', 8);
      const stops = sortByNumericLabel(ramp.stops, (s) => s.label);
      stops.forEach((stop) => row.appendChild(instantiateColorSwatch(masters.color, variablesByName, stop)));
      rampGroup.appendChild(row);
      section.appendChild(rampGroup);
    });
    root.appendChild(section);
  }

  if (msg.typography && msg.typography.items && msg.typography.items.length) {
    const section = makeAutoLayoutFrame('Typography', 'VERTICAL', 16);
    section.appendChild(makeSectionHeading('Typography'));
    const row = makeAutoLayoutFrame('Row', 'HORIZONTAL', 20);
    const items = sortByNumericLabel(msg.typography.items, (i) => i.label);
    items.forEach((item) => row.appendChild(instantiateTypeSpecimen(masters.typography, variablesByName, item)));
    section.appendChild(row);
    root.appendChild(section);
  }

  if (msg.spacing && msg.spacing.length) {
    const section = makeAutoLayoutFrame('Spacing', 'VERTICAL', 16);
    section.appendChild(makeSectionHeading('Spacing'));
    // Plain frames stacked top-to-bottom, each holding an unbound rectangle
    // sized with a hard pixel width — see createSpacingTile() for why this
    // avoids auto-layout/variable-binding entirely instead of fighting it.
    const column = makeAutoLayoutFrame('Column', 'VERTICAL', 12);
    const items = sortByNumericLabel(msg.spacing, (i) => i.label);
    items.forEach((item) => {
      const tile = createSpacingTile(item);
      column.appendChild(tile);
      // tile is a plain (non-auto-layout) frame manually resized to fit its
      // content in createSpacingTile() — HUG requires auto-layout and would
      // throw "Canvas error: ... HUG can only be set on auto-layout frames".
    });
    section.appendChild(column);
    root.appendChild(section);
  }

  if (msg.radius && msg.radius.length) {
    const section = makeAutoLayoutFrame('Radius', 'VERTICAL', 16);
    section.appendChild(makeSectionHeading('Radius'));
    const row = makeAutoLayoutFrame('Row', 'HORIZONTAL', 12);
    const items = sortByNumericLabel(msg.radius, (i) => i.label);
    items.forEach((item) => row.appendChild(instantiateRadiusTile(masters.radius, variablesByName, item)));
    section.appendChild(row);
    root.appendChild(section);
  }

  if (msg.elevation && msg.elevation.length) {
    const section = makeAutoLayoutFrame('Elevation', 'VERTICAL', 16);
    section.appendChild(makeSectionHeading('Elevation'));
    const row = makeAutoLayoutFrame('Row', 'HORIZONTAL', 24);
    const levels = msg.elevation.slice().sort((a, b) => a.level - b.level);
    for (const item of levels) {
      row.appendChild(await instantiateElevationCard(masters.elevation, effectByName, item));
    }
    section.appendChild(row);
    root.appendChild(section);
  }

  // Keep the library out of the way of the documentation layout: pin the doc
  // frame at the origin and place the component library below it, using its
  // now-final height (auto-layout has already resolved by this point).
  root.x = 0;
  root.y = 0;
  libraryFrame.x = 0;
  libraryFrame.y = root.y + root.height + 80;

  figma.viewport.scrollAndZoomIntoView([root, libraryFrame]);
  figma.ui.postMessage({ type: 'canvas-complete' });
}

function makeSectionHeading(text) {
  const h = figma.createText();
  h.name = 'Section Heading';
  h.textAutoResize = 'WIDTH_AND_HEIGHT';
  h.fontSize = 16;
  h.characters = text;
  return h;
}

figma.ui.onmessage = async (msg) => {
  try {
    if (msg.type === 'ui-ready' || msg.type === 'load-collections') {
      const collections = await loadCollections();
      figma.ui.postMessage({ type: 'collections', collections });
      if (msg.type === 'ui-ready') {
        const families = await loadFontFamilies();
        figma.ui.postMessage({ type: 'font-families', families });
      }
    } else if (msg.type === 'get-fonts') {
      const families = await loadFontFamilies();
      figma.ui.postMessage({ type: 'font-families', families });
    } else if (msg.type === 'refresh-collections') {
      const collections = await loadCollections();
      figma.ui.postMessage({ type: 'collections-updated', collections });
    } else if (msg.type === 'check-collisions') {
      const collisions = msg.mode === 'effects'
        ? await checkEffectCollisions(msg.names)
        : await checkVariableCollisions(msg.collectionId, msg.names);
      figma.ui.postMessage({ type: 'collision-result', mode: msg.mode || 'variables', collisions, requestId: msg.requestId });
    } else if (msg.type === 'export-variables') {
      await exportVariables(msg);
    } else if (msg.type === 'export-effects') {
      await exportEffects(msg);
    } else if (msg.type === 'generate-canvas') {
      try {
        await generateCanvas(msg);
      } catch (err) {
        figma.ui.postMessage({ type: 'canvas-error', message: err && err.message ? err.message : String(err) });
      }
    } else if (msg.type === 'generate-canvas-from-collection') {
      try {
        const payload = await inspectCollectionForCanvas(msg.collectionId);
        if (!payload) {
          figma.ui.postMessage({ type: 'canvas-error', message: 'Selected collection no longer exists.' });
        } else {
          await generateCanvas(payload);
        }
      } catch (err) {
        figma.ui.postMessage({ type: 'canvas-error', message: err && err.message ? err.message : String(err) });
      }
    } else if (msg.type === 'close') {
      figma.closePlugin();
    }
  } catch (err) {
    figma.ui.postMessage({ type: 'export-error', message: err && err.message ? err.message : String(err) });
  }
};
