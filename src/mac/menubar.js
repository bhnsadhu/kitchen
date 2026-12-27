// The Kitchen icon in the Mac menu bar. This isn't a Node module: macOS runs it
// with its own osascript, so there's nothing to build or install, and
// src/node/menubar.js starts it.
//
// It only draws. What to show arrives on stdin, one line of JSON at a time (see
// src/core/menubar.js), and the id of whatever you click goes out on stdout.
// When Kitchen stops, stdin closes and this quits.
// @ts-nocheck
ObjC.import('Cocoa');

// The mark is a K: a cursor and a chevron. Here it gets up to three cursors, one
// for each agent cooking. The one that makes the K comes first and lights first.
const BARS = ['M10 2h3v14h-3z', 'M5 2h3v14H5z', 'M0 2h3v14H0z'];
const CHEVRON = 'm21.4 2.9-6.1 6.1 6.1 6.1';
const MARK = 23;
const HEIGHT = 18;
const BLOCK = 14;

const text = (s) => $(String(s));

function drawing(width, shapes) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}">${shapes}</svg>`;
  return $.NSImage.alloc.initWithData(text(svg).dataUsingEncoding($.NSUTF8StringEncoding));
}

/** macOS only fades a shape that has a fill colour too. */
const mark = (lit) => drawing(MARK, `${BARS.map((d, i) => `<path d="${d}" fill="#000" fill-opacity="${i < lit ? 1 : 0.3}"/>`).join('')}<path d="${CHEVRON}" fill="none" stroke="#000" stroke-width="3.8"/>`);

/**
 * One cursor lit per agent cooking, the rest faint. When agents need you, how
 * many is cut out of a solid block next to it, like their rows in Kitchen.
 */
function icon(lit, waiting) {
  const count = text(waiting);
  const style = $({ NSFont: $.NSFont.systemFontOfSizeWeight(11, $.NSFontWeightBold) });
  const size = count.sizeWithAttributes(style);
  const block = Math.max(BLOCK, Math.ceil(size.width) + 6);
  const width = MARK + (waiting ? 4 + block : 0);

  // Twice the pixels, so it's sharp on every screen.
  const pixels = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, width * 2, HEIGHT * 2, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0);
  pixels.setSize($.NSMakeSize(width, HEIGHT));
  $.NSGraphicsContext.saveGraphicsState;
  const context = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(pixels);
  $.NSGraphicsContext.setCurrentContext(context);
  mark(lit).drawInRect($.NSMakeRect(0, 0, MARK, HEIGHT));
  if (waiting) {
    const left = width - block;
    const bottom = (HEIGHT - BLOCK) / 2;
    $.NSColor.blackColor.set;
    $.NSRectFill($.NSMakeRect(left, bottom, block, BLOCK));
    context.setCompositingOperation($.NSCompositingOperationDestinationOut);
    count.drawAtPointWithAttributes($.NSMakePoint(left + (block - size.width) / 2, bottom + (BLOCK - size.height) / 2), style);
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
      // Its agent's cursor.
      const image = drawing(7, `<path d="M0 2h7v14H0z" fill="${row.color}"/>`);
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
