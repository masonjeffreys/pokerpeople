// Checks that a table is playable on a phone and on a laptop, for every table size
// up to the maximum of 10 seats: every seat fits on screen without overlapping,
// your cards and the board are visible, and the buttons can actually be tapped.

const { test, expect, devices } = require('@playwright/test');
const {
    newTableCode, seatPlayers, startGame, activePage,
    checkDownToShowdown, chipTotal, closeAll
} = require('./helpers');
const { layoutProblems, buttonProblems, expectPlayable: expectPlayableFor } = require('./layout');
const expectPlayable = (pages) => expectPlayableFor(pages, NAMES);

const MAX_PLAYERS = 10;
const NAMES = ['Alice', 'Bob', 'Cara', 'Dan', 'Eve', 'Finn', 'Gus', 'Hana', 'Ivan', 'Jo', 'Kai'];

// Device options are applied to Chromium contexts, so this checks screen size,
// touch and the mobile browser layout, not Safari itself.
const { defaultBrowserType, ...iPhone } = devices['iPhone 13'];
const DEVICES = [
    { name: 'phone (iPhone 13, 390x844)', options: iPhone },
    { name: 'laptop (1366x768)', options: { viewport: { width: 1366, height: 768 } } }
];

for (const device of DEVICES) {
    test.describe(device.name, () => {

        for (let playerCount = 2; playerCount <= MAX_PLAYERS; playerCount++) {
            test(`${playerCount} players fit on every player's screen`, async ({ browser }) => {
                const pages = await seatPlayers(browser, newTableCode(), NAMES.slice(0, playerCount), device.options);
                await startGame(pages);
                for (const page of pages) {
                    await expect(page.locator('div[id^="player"][id$="box"]')).toHaveCount(playerCount);
                    await expect(page.locator('#self [id$="card1"]')).toHaveClass(/bg-white/);
                }
                await activePage(pages);
                await expectPlayable(pages);
                await closeAll(pages);
            });
        }

        test(`a full ${MAX_PLAYERS}-player hand can be played start to finish`, async ({ browser }) => {
            test.slow(); // ten browsers taking turns
            const pages = await seatPlayers(browser, newTableCode(), NAMES.slice(0, MAX_PLAYERS), device.options);
            await startGame(pages);

            // Check the screen of whoever is due to act, on every turn.
            await checkDownToShowdown(pages, async (page) => {
                expect(await buttonProblems(page), 'buttons for the player to act').toEqual([]);
                expect(await layoutProblems(page), 'layout for the player to act').toEqual([]);
            });

            for (const page of pages) {
                await expect(page.locator('#results')).toContainText('Winner:');
                await expect(page.locator('#commonCards .bg-white')).toHaveCount(5);
            }
            await expectPlayable(pages); // results and the Deal button must fit too
            expect(await chipTotal(pages[0])).toBe(MAX_PLAYERS * 100);

            await pages[3].click('#nextHandBtn');
            for (const page of pages) {
                await expect(page.locator('#results')).not.toContainText('Winner:');
                await expect(page.locator('#self [id$="card1"]')).toHaveClass(/bg-white/);
            }
            await closeAll(pages);
        });

        test(`results for a pot split up to 4 ways fit on a full table`, async ({ browser }) => {
            // Real cards are random, so render split-pot results with the page's own
            // results renderer to check the layout.
            const pages = await seatPlayers(browser, newTableCode(), NAMES.slice(0, MAX_PLAYERS), device.options);
            await startGame(pages);
            const page = pages[4];
            for (let winners = 2; winners <= 4; winners++) {
                await page.evaluate((count) => {
                    document.getElementById('results').innerHTML = '';
                    const pot = [];
                    for (let i = 0; i < count; i++) {
                        pot.push({ winner_name: 'Player ' + i + ' Tester', amount: 25, winning_hand: "Two Pair, Q's & 7's" });
                    }
                    window.updateResults([pot]);
                }, winners);
                expect(await layoutProblems(page), `layout with ${winners} winners`).toEqual([]);
                expect(await buttonProblems(page), `Deal button with ${winners} winners`).toEqual([]);
            }
            await closeAll(pages);
        });
    });
}

test.describe('Table size limit', () => {

    test(`an 11th player cannot join a full table`, async ({ browser }) => {
        const code = newTableCode();
        const pages = await seatPlayers(browser, code, NAMES.slice(0, MAX_PLAYERS));
        const extra = await browser.newContext();
        await extra.route(/googletagmanager|google-analytics/, route => route.abort());
        const page = await extra.newPage();
        await page.goto('/');
        await page.fill('#firstName', NAMES[MAX_PLAYERS]);
        await page.fill('#lastName', 'Tester');
        await page.fill('#gameCode', code);
        await page.click('button[name="joinGame"]');

        await expect(page.getByText('That table is full')).toBeVisible();
        await expect(page).not.toHaveURL(/\/game\//);
        // Players already seated still see exactly ten seats.
        await expect(pages[0].locator('#playerListDiv p')).toHaveCount(MAX_PLAYERS);
        await closeAll([...pages, page]);
    });

    test('a seated player can rejoin a full table', async ({ browser }) => {
        const code = newTableCode();
        const pages = await seatPlayers(browser, code, NAMES.slice(0, MAX_PLAYERS));
        await pages[9].goto('/game/' + code);
        await expect(pages[9].locator('#playerListDiv p')).toHaveCount(MAX_PLAYERS);
        await closeAll(pages);
    });
});
