// Browser tests for creating, joining and playing a table.
// Each player gets their own browser context, so they have their own session cookie,
// just like separate people on separate devices.

const { test, expect } = require('@playwright/test');

const {
    newTableCode, joinTable, seatPlayers, startGame, hasTurn, activePage,
    checkDownToShowdown, chipTotal, closeAll
} = require('./helpers');

test.describe('Home page', () => {

    test('shows the join form', async ({ page }) => {
        await page.route(/googletagmanager|google-analytics/, route => route.abort());
        await page.goto('/');
        await expect(page).toHaveTitle('Poker for People');
        await expect(page.getByRole('heading', { name: 'Poker for People' })).toBeVisible();
        await expect(page.locator('#firstName')).toBeVisible();
        await expect(page.locator('#lastName')).toBeVisible();
        await expect(page.locator('#gameCode')).toBeVisible();
        await expect(page.locator('button[name="joinGame"]')).toHaveText(/Join \(or create\) a table/);
    });

    test('will not join a table without a name', async ({ page }) => {
        await page.route(/googletagmanager|google-analytics/, route => route.abort());
        await page.goto('/');
        await page.fill('#gameCode', newTableCode());
        const [response] = await Promise.all([
            page.waitForResponse(r => r.url().endsWith('/joinGame')),
            page.click('button[name="joinGame"]')
        ]);
        expect(response.status()).toBe(400);
        expect(page.url()).not.toContain('/game/');
    });

    test('sends visitors who have not joined a table back home', async ({ page }) => {
        await page.route(/googletagmanager|google-analytics/, route => route.abort());
        await page.goto('/game/' + newTableCode());
        await expect(page).toHaveURL(/\/$/);
        await expect(page.locator('#firstName')).toBeVisible();
    });
});

test.describe('Creating and joining a table', () => {

    test('the first player to use a table code creates the table', async ({ browser }) => {
        const code = newTableCode();
        const page = await joinTable(browser, { firstName: 'Alice', lastName: 'Ace', code });
        await expect(page).toHaveURL(new RegExp('/game/' + code + '$'));
        await expect(page.locator('#startGameDiv')).toBeVisible();
        await expect(page.locator('#playerListDiv')).toHaveText('Alice Ace');
        await expect(page.locator('#startingChipsAmount')).toHaveText('100');
        await expect(page.locator('#startGameBtn')).toBeVisible();
        await closeAll([page]);
    });

    test('table codes ignore capitals and spaces', async ({ browser }) => {
        const code = newTableCode();
        const page = await joinTable(browser, { firstName: 'Alice', lastName: 'Ace', code: ' ' + code.toUpperCase().replace('E2E', 'E2 E') });
        await expect(page).toHaveURL(new RegExp('/game/' + code + '$'));
        await closeAll([page]);
    });

    test('a second player joins the same table and both see each other', async ({ browser }) => {
        const code = newTableCode();
        const alice = await joinTable(browser, { firstName: 'Alice', lastName: 'Ace', code });
        await expect(alice.locator('#playerListDiv')).toHaveText('Alice Ace');
        const bob = await joinTable(browser, { firstName: 'Bob', lastName: 'King', code });
        for (const page of [alice, bob]) {
            await expect(page.locator('#playerListDiv')).toContainText('Alice Ace');
            await expect(page.locator('#playerListDiv')).toContainText('Bob King');
        }
        await closeAll([alice, bob]);
    });

    test('a returning player finds their name and table filled in', async ({ browser }) => {
        const code = newTableCode();
        const page = await joinTable(browser, { firstName: 'Alice', lastName: 'Ace', code });
        await page.goto('/');
        await expect(page.locator('#firstName')).toHaveValue('Alice');
        await expect(page.locator('#lastName')).toHaveValue('Ace');
        await expect(page.locator('#gameCode')).toHaveValue(code);
        await closeAll([page]);
    });

    test('logging out clears the remembered details', async ({ browser }) => {
        const code = newTableCode();
        const page = await joinTable(browser, { firstName: 'Alice', lastName: 'Ace', code });
        await page.goto('/logout');
        await expect(page).toHaveURL(/\/$/);
        await expect(page.locator('#firstName')).toHaveValue('');
        await expect(page.locator('#gameCode')).toHaveValue('');
        await closeAll([page]);
    });

    test('changing the starting chips shows the new amount to everyone', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        await pages[0].locator('#startingChips button').last().click();
        for (const page of pages) {
            await expect(page.locator('#startingChipsAmount')).toHaveText('110');
        }
        await pages[1].locator('#startingChips button').first().click();
        await pages[1].locator('#startingChips button').first().click();
        for (const page of pages) {
            await expect(page.locator('#startingChipsAmount')).toHaveText('90');
        }
        await startGame(pages);
        // Two stacks of 90, less the 1/2 blinds already in the pot.
        expect(await chipTotal(pages[0])).toBe(177);
        await closeAll(pages);
    });
});

test.describe('Playing a hand', () => {

    test('starting the game deals each player two cards that only they can see', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob', 'Cara']);
        await startGame(pages);
        for (const page of pages) {
            // Own cards face up, everyone else's face down.
            await expect(page.locator('#self [id$="card1"]')).toHaveClass(/bg-white/);
            await expect(page.locator('#self [id$="card2"]')).toHaveClass(/bg-white/);
            await expect(page.locator('[id$="card1"].bg-white')).toHaveCount(1);
            // Board not dealt yet.
            await expect(page.locator('#commonCards .bg-white')).toHaveCount(0);
            // Everyone sees who is up.
            await expect(page.locator('#nextUp').first()).toContainText('is up.');
        }
        // Blinds are 1/2, so 3 chips are in the pot.
        expect(await chipTotal(pages[0])).toBe(297);
        await activePage(pages); // exactly one player is asked to act
        await closeAll(pages);
    });

    test('only the player whose turn it is gets action buttons', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        await startGame(pages);
        const active = await activePage(pages);
        const waiting = pages.find(p => p !== active);
        await expect(active.locator('#foldBtn')).toBeVisible();
        await expect(active.locator('#callBtn')).toHaveText('Call: 1');
        await expect(waiting.locator('#foldBtn')).toBeHidden();
        await expect(waiting.locator('#callBtn')).toBeHidden();
        await expect(waiting.locator('#checkBtn')).toBeHidden();
        await closeAll(pages);
    });

    test('players can check a hand down to a showdown and deal the next hand', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        await startGame(pages);
        await checkDownToShowdown(pages);
        for (const page of pages) {
            await expect(page.locator('#commonCards .bg-white')).toHaveCount(5);
            await expect(page.locator('#results')).toContainText('Winner:');
            await expect(page.locator('#nextHandBtn')).toBeVisible();
        }
        expect(await chipTotal(pages[0])).toBe(200);

        await pages[1].click('#nextHandBtn');
        for (const page of pages) {
            await expect(page.locator('#results')).not.toContainText('Winner:');
            await expect(page.locator('#commonCards .bg-white')).toHaveCount(0);
            await expect(page.locator('#self [id$="card1"]')).toHaveClass(/bg-white/);
        }
        expect(await chipTotal(pages[0])).toBe(197);
        await closeAll(pages);
    });

    test('a bet can be made with the bet slider', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        await startGame(pages);
        const active = await activePage(pages);
        await expect(active.locator('#betBtn')).toBeVisible();
        await active.locator('#betAmount').fill('6');
        await expect(active.locator('#betBtn')).toHaveText('Bet 6');
        await active.click('#betBtn');
        const other = pages.find(p => p !== active);
        // Small blind put in 6 more, for 7 total against the big blind's 2.
        await expect(other.locator('#callBtn')).toHaveText('Call: 5');
        await expect(other.locator('#lastAction').first()).toContainText('bet 6');
        await closeAll(pages);
    });

    test('when everyone else folds, the winner can hide their cards', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        await startGame(pages);
        const folder = await activePage(pages);
        await folder.click('#foldBtn');
        const winner = pages.find(p => p !== folder);
        await expect(winner.locator('#muckBtnTrue')).toBeVisible();
        await expect(winner.locator('#muckBtnFalse')).toBeVisible();
        await expect(folder.locator('#muckBtnTrue')).toBeHidden();
        await winner.click('#muckBtnTrue');
        for (const page of pages) {
            await expect(page.locator('#results')).toContainText('Hand: hidden');
        }
        await closeAll(pages);
    });

    test('when everyone else folds, the winner can show their cards', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        await startGame(pages);
        const folder = await activePage(pages);
        await folder.click('#foldBtn');
        const winner = pages.find(p => p !== folder);
        await winner.click('#muckBtnFalse');
        for (const page of pages) {
            await expect(page.locator('#results')).toContainText('Winner:');
            await expect(page.locator('#results')).not.toContainText('Hand: hidden');
        }
        await closeAll(pages);
    });

    test('acting out of turn is refused and does not stop the game', async ({ browser }) => {
        const pages = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        await startGame(pages);
        const active = await activePage(pages);
        const waiting = pages.find(p => p !== active);
        await waiting.evaluate(() => window.fold());
        await expect(waiting.locator('#errorsContainer')).toContainText('turn');
        // The player whose turn it is can still act.
        await active.click('#callBtn');
        await expect(active.locator('#lastAction').first()).toContainText('calls');
        await expect(waiting.locator('#checkBtn')).toBeVisible();
        await closeAll(pages);
    });

    test('a player who joins mid-hand waits for the next deal', async ({ browser }) => {
        const code = newTableCode();
        const pages = await seatPlayers(browser, code, ['Alice', 'Bob']);
        await startGame(pages);
        const late = await joinTable(browser, { firstName: 'Late', lastName: 'Comer', code });
        await expect(late.locator('#self')).toContainText('Late');
        await expect(late.locator('#self [id$="card1"]')).not.toHaveClass(/bg-white/);
        expect(await hasTurn(late)).toBe(false);
        await checkDownToShowdown(pages);
        await pages[0].click('#nextHandBtn');
        await expect(late.locator('#self [id$="card1"]')).toHaveClass(/bg-white/);
        await closeAll([...pages, late]);
    });
});

test.describe('Several tables at once', () => {

    test('actions at one table do not affect another', async ({ browser }) => {
        const tableA = await seatPlayers(browser, newTableCode(), ['Alice', 'Bob']);
        const tableB = await seatPlayers(browser, newTableCode(), ['Cara', 'Dan']);
        await startGame(tableA);
        await startGame(tableB);

        // Act at table A after table B's players connected most recently.
        const activeA = await activePage(tableA);
        await activeA.click('#callBtn');
        await expect(activeA.locator('#lastAction').first()).toContainText('calls');

        // Table B is untouched and its players can still act.
        await expect(tableB[0].locator('#lastAction').first()).not.toContainText('calls');
        const activeB = await activePage(tableB);
        await activeB.click('#callBtn');
        await expect(activeB.locator('#lastAction').first()).toContainText('calls');
        await closeAll([...tableA, ...tableB]);
    });
});
