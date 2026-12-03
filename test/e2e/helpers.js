// Shared helpers for the browser tests.
const { expect } = require('@playwright/test');

let tableCounter = 0;
function newTableCode() {
    tableCounter += 1;
    return 'e2e' + Date.now().toString(36) + tableCounter;
}

// Open a fresh browser context (its own cookies, like a separate device) and join a table.
// contextOptions can set a device, e.g. { viewport, isMobile, hasTouch, userAgent }.
async function joinTable(browser, { firstName, lastName, code }, contextOptions = {}) {
    const context = await browser.newContext(contextOptions);
    // Keep tests offline: the layout loads Google Analytics.
    await context.route(/googletagmanager|google-analytics/, route => route.abort());
    const page = await context.newPage();
    await page.goto('/');
    await page.fill('#firstName', firstName);
    await page.fill('#lastName', lastName);
    await page.fill('#gameCode', code);
    await page.click('button[name="joinGame"]');
    await page.waitForURL('**/game/**');
    return page;
}

// Seat several players at one table and wait until everyone sees the full player list.
async function seatPlayers(browser, code, names, contextOptions = {}) {
    const pages = [];
    for (const name of names) {
        pages.push(await joinTable(browser, { firstName: name, lastName: 'Tester', code }, contextOptions));
    }
    for (const page of pages) {
        for (const name of names) {
            await expect(page.locator('#playerListDiv')).toContainText(name + ' Tester');
        }
    }
    return pages;
}

async function startGame(pages) {
    await pages[0].click('#startGameBtn');
    for (const page of pages) {
        await expect(page.locator('#startGameDiv')).toBeHidden();
    }
}

async function hasTurn(page) {
    for (const id of ['#checkBtn', '#callBtn', '#muckBtnTrue', '#nextStreetBtn']) {
        if (await page.locator(id).isVisible()) return true;
    }
    return false;
}

// The page whose player is due to act: the only one with an action button showing.
async function activePage(pages) {
    await expect.poll(async () => {
        let count = 0;
        for (const page of pages) {
            if (await hasTurn(page)) count += 1;
        }
        return count;
    }).toBe(1);
    for (const page of pages) {
        if (await hasTurn(page)) return page;
    }
}

// Have whoever is due check (or call, if there's a bet) until the hand reaches a result.
// onTurn(page) runs before each action, e.g. to check the layout.
async function checkDownToShowdown(pages, onTurn = async () => {}) {
    for (let i = 0; i < 60; i++) {
        if (await pages[0].locator('#results').getByText('Winner:').count() > 0) return;
        const page = await activePage(pages);
        await onTurn(page);
        const lastAction = await page.locator('#lastAction').first().innerText();
        if (await page.locator('#nextStreetBtn').isVisible()) await page.click('#nextStreetBtn');
        else if (await page.locator('#callBtn').isVisible()) await page.click('#callBtn');
        else await page.click('#checkBtn');
        await expect(page.locator('#lastAction').first()).not.toHaveText(lastAction);
    }
    throw new Error('Hand never reached showdown');
}

async function chipTotal(page) {
    const texts = await page.locator('[id^="player"][id$="chips"]').allInnerTexts();
    return texts.reduce((sum, t) => sum + parseInt(t, 10), 0);
}

async function closeAll(pages) {
    for (const page of pages) {
        await page.context().close();
    }
}

module.exports = {
    newTableCode, joinTable, seatPlayers, startGame, hasTurn, activePage,
    checkDownToShowdown, chipTotal, closeAll
};
