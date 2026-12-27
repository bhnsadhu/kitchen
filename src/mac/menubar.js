// The Kitchen icon in the Mac menu bar. This isn't a Node module: macOS runs it
// with its own osascript, so there's nothing to build or install, and
// src/node/menubar.js starts it.
//
// It only draws. What to show arrives on stdin, one line of JSON at a time (see
// src/core/menubar.js), and the id of whatever you click goes out on stdout.
// When Kitchen stops, stdin closes and this quits.
// @ts-nocheck
ObjC.import('Cocoa');

// The mark from ui/icon.svg, middle flame first: it's the first one lit.
const FLAMES = [
  'M32 9c4.4 8 5.4 13.5 5.4 18.5a5.4 5.4 0 0 1-10.8 0C26.6 22.5 27.6 17 32 9Z',
  'M19.5 17c4 6.2 4.8 10.4 4.6 14.2a4.7 4.7 0 0 1-9.3-.8c.2-4 1.7-8 4.7-13.4Z',
  'M44.5 17c-4 6.2-4.8 10.4-4.6 14.2a4.7 4.7 0 0 0 9.3-.8c-.2-4-1.7-8-4.7-13.4Z',
];
const HEIGHT = 18;
const MARK = 17.28;
const PILL = 15;

const text = (s) => $(String(s));

/** The burner. macOS only fades a shape that has a fill colour too. */
function burner(fire, ring, lit = FLAMES.length) {
  const flames = FLAMES.map((d, i) => `<path d="${d}" fill="${fire}" fill-opacity="${i < lit ? 1 : 0.3}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${MARK}" height="${HEIGHT}" viewBox="8 6 48 50">${flames}<ellipse cx="32" cy="43" rx="21" ry="8.5" fill="none" stroke="${ring}" stroke-width="5"/></svg>`;
  return $.NSImage.alloc.initWithData(text(svg).dataUsingEncoding($.NSUTF8StringEncoding));
}

/**
 * One flame lit per agent cooking, the rest faint. When agents need you, how
 * many is cut out of a pill next to it.
 */
function icon(lit, waiting) {
  const count = text(waiting);
  const style = $({ NSFont: $.NSFont.systemFontOfSizeWeight(11, $.NSFontWeightBold) });
  const size = count.sizeWithAttributes(style);
  const pill = Math.max(PILL, Math.ceil(size.width) + 8);
  const width = Math.ceil(MARK) + (waiting ? 4 + pill : 0);

  // Twice the pixels, so it's sharp on every screen.
  const pixels = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, width * 2, HEIGHT * 2, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  pixels.setSize($.NSMakeSize(width, HEIGHT));
  $.NSGraphicsContext.saveGraphicsState;
  const context = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(pixels);
  $.NSGraphicsContext.setCurrentContext(context);
  burner('#000', '#000', lit).drawInRect($.NSMakeRect(0, 0, MARK, HEIGHT));
  if (waiting) {
    const left = width - pill;
    const bottom = (HEIGHT - PILL) / 2;
    $.NSColor.blackColor.set;
    $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(left, bottom, pill, PILL), PILL / 2, PILL / 2).fill;
    context.setCompositingOperation($.NSCompositingOperationDestinationOut);
    count.drawAtPointWithAttributes($.NSMakePoint(left + (pill - size.width) / 2, bottom + (PILL - size.height) / 2), style);
  }
  $.NSGraphicsContext.restoreGraphicsState;

  const image = $.NSImage.alloc.initWithSize($.NSMakeSize(width, HEIGHT));
  image.addRepresentation(pixels);
  // macOS picks black or white to suit the menu bar.
  image.setTemplate(true);
  return image;
}

/** Put the rows in the menu. Older macOS has no second line or headings, so they go in the title. */
function fill(menu, rows, target) {
  menu.removeAllItems;
  for (const row of rows) {
    if (row.gap) {
      menu.addItem($.NSMenuItem.separatorItem);
      continue;
    }
    if (row.head) {
      const headings = $.NSMenuItem.respondsToSelector('sectionHeaderWithTitle:');
      const head = headings ? $.NSMenuItem.sectionHeaderWithTitle(row.head) : $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(row.head, null, '');
      head.setEnabled(false);
      menu.addItem(head);
      continue;
    }
    const twoLines = $.NSMenuItem.instancesRespondToSelector('setSubtitle:');
    const item = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(row.note && !twoLines ? `${row.title}: ${row.note}` : row.title, 'pick:', '');
    if (row.note && twoLines) item.setSubtitle(row.note);
    if (row.color) {
      const image = burner(row.color, '#8e8e93');
      image.setAccessibilityDescription(row.who);
      item.setImage(image);
      item.setToolTip(row.who);
    }
    item.setRepresentedObject(text(row.id));
    item.setTarget(target);
    menu.addItem(item);
  }
}

function run() {
  $.NSApplication.sharedApplication;
  // In the menu bar only: no Dock icon, and never in front of what you're doing.
  $.NSApp.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  const input = $.NSFileHandle.fileHandleWithStandardInput;
  const output = $.NSFileHandle.fileHandleWithStandardOutput;
  let item = null;
  let shown = null;
  let unread = '';

  const show = (next) => {
    if (!item) {
      item = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSVariableStatusItemLength);
      const menu = $.NSMenu.alloc.init;
      menu.setAutoenablesItems(false);
      menu.setDelegate(kitchen);
      item.setMenu(menu);
    }
    if (!shown || shown.lit !== next.lit || shown.waiting !== next.waiting) item.button.setImage(icon(next.lit, next.waiting));
    if (shown?.label !== next.label) {
      item.button.setToolTip(next.label);
      item.button.setAccessibilityLabel(next.label);
    }
    shown = next;
  };

  ObjC.registerSubclass({
    name: 'KitchenMenuBar',
    protocols: ['NSMenuDelegate'],
    methods: {
      'read:': {
        types: ['void', ['id']],
        implementation: (note) => {
          const data = note.userInfo.objectForKey('NSFileHandleNotificationDataItem');
          // Long numbers arrive here as text.
          if (Number(data.length) === 0) return $.NSApp.terminate(null);
          unread += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
          const lines = unread.split('\n');
          unread = lines.pop();
          // Only the newest counts.
          if (lines.length) show(JSON.parse(lines.pop()));
          input.readInBackgroundAndNotify;
        },
      },
      'menuNeedsUpdate:': { types: ['void', ['id']], implementation: (menu) => fill(menu, shown.rows, kitchen) },
      'pick:': { types: ['void', ['id']], implementation: (chosen) => output.writeData(text(`${chosen.representedObject.js}\n`).dataUsingEncoding($.NSUTF8StringEncoding)) },
    },
  });
  const kitchen = $.KitchenMenuBar.alloc.init;
  $.NSNotificationCenter.defaultCenter.addObserverSelectorNameObject(kitchen, 'read:', 'NSFileHandleReadCompletionNotification', input);
  input.readInBackgroundAndNotify;
  $.NSApp.run;
}
