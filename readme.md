# Poker for People
This is an open source GPL licensed Node.js poker game. I'm writing blog articles to follow its development as I improve the project. Here's the intro article: [Crowdsourced Learning: Javascript Texas Hold 'em App, Part 1](https://medium.com/@masonjeffreys/crowdsourced-learning-javascript-texas-hold-em-app-part-1-55473a01e35b)
  
## License
This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

  

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.

  

You should have received a copy of the GNU General Public License along with this program. If not, see <https://www.gnu.org/licenses/>.

## Contributing
Pull down a copy, change code and submit pull request :)

## To get started

Pull down master

(if needing a clean start: delete node_modules)

npm install

  ## Running Tests
npm run test:unit // game rules and logic

npm run test:integration // server routes

npm run test:e2e // real browsers playing at a real server (headless Chromium)

The first time you run the e2e tests, install the browser with: npx playwright install chromium

To watch the browser tests run: npx playwright test --headed

## Running Dev Server
npm run start:dev