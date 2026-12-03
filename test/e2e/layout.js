// Layout checks for the browser tests: is everything a player needs on screen,
// not overlapping anything else, and are the buttons tappable?
const { expect } = require('@playwright/test');

const ACTION_BUTTONS = ['#foldBtn', '#checkBtn', '#callBtn', '#betBtn', '#muckBtnTrue', '#muckBtnFalse', '#nextStreetBtn', '#nextHandBtn'];

// Everything a player needs to see must be on screen, and no two visible things may overlap:
// seats (with their chips, cards and dealer/blind markers), the board, the pot, the status text,
// the action buttons and bet slider, the results and the menu button.
// Returns a list of problems (empty when the layout is fine).
async function layoutProblems(page) {
    return page.evaluate(() => {
        const problems = [];
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const slack = 1;

        const visible = (el) => {
            if (!el) return false;
            const style = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return style.display !== 'none' && style.visibility !== 'hidden' && r.width > 0 && r.height > 0 && el.offsetParent !== null;
        };
        const onScreen = (r) => r.left >= -slack && r.top >= -slack && r.right <= vw + slack && r.bottom <= vh + slack;
        const overlap = (a, b) => {
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            return w > 2 && h > 2;
        };
        const describe = (r) => `[${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}]`;

        const items = [];
        const add = (name, el, rect) => { if (visible(el)) items.push({ name, el, rect: rect || el.getBoundingClientRect() }); };
        // Text blocks are measured by the text itself, not the (wider) box it sits in.
        const textRect = (el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };

        document.querySelectorAll('div[id^="player"]').forEach(el => {
            if (/^player\d+$/.test(el.id)) add(el.querySelector('[id$="firstname"]').textContent + "'s seat", el);
        });
        add('board', document.getElementById('commonCards'));
        document.querySelectorAll('#potHolder > div').forEach((el, i) => add('pot ' + (i + 1), el));
        document.querySelectorAll('[id="lastAction"], [id="nextUp"]').forEach(el => add('status text "' + el.textContent.trim().slice(0, 30) + '"', el, textRect(el)));
        ['foldBtn', 'checkBtn', 'callBtn', 'muckBtnTrue', 'muckBtnFalse', 'nextStreetBtn', 'betLabel', 'betAmount', 'betBtn']
            .forEach(id => add(id, document.getElementById(id)));
        document.querySelectorAll('#results > *').forEach((el, i) => add('results ' + (i + 1), el));
        add('menu button', document.querySelector('.mobile-menu-button'));

        items.forEach(({ name, rect: r }) => {
            if (!onScreen(r)) problems.push(`${name} is off screen ${describe(r)} in ${vw}x${vh}`);
        });
        for (let i = 0; i < items.length; i++) {
            for (let j = i + 1; j < items.length; j++) {
                const a = items[i], b = items[j];
                if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
                if (overlap(a.rect, b.rect)) {
                    problems.push(`${a.name} ${describe(a.rect)} overlaps ${b.name} ${describe(b.rect)}`);
                }
            }
        }
        return problems;
    });
}

// Every action button showing must be on screen and tappable (not covered by anything).
async function buttonProblems(page) {
    const problems = [];
    const viewport = page.viewportSize();
    for (const id of ACTION_BUTTONS) {
        const button = page.locator(id);
        if (!(await button.isVisible())) continue;
        const box = await button.boundingBox();
        if (box.x < 0 || box.y < 0 || box.x + box.width > viewport.width || box.y + box.height > viewport.height) {
            problems.push(`${id} is off screen at [${Math.round(box.x)},${Math.round(box.y)}] in ${viewport.width}x${viewport.height}`);
            continue;
        }
        try {
            await button.click({ trial: true, timeout: 1000 });
        } catch (err) {
            problems.push(`${id} cannot be tapped: ${err.message.split('\n')[0]}`);
        }
    }
    return problems;
}

async function expectPlayable(pages, names) {
    for (const [i, page] of pages.entries()) {
        const problems = [...await layoutProblems(page), ...await buttonProblems(page)];
        expect(problems, `layout problems on ${names[i]}'s screen`).toEqual([]);
    }
}

module.exports = { layoutProblems, buttonProblems, expectPlayable, ACTION_BUTTONS };
