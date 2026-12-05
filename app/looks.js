// The looks a manager can choose for the public website. A look changes the
// nameplate, the layout of the pages, the type and the drawn covers; the colour
// stays a setting of its own, and each look only suggests one. The journal keeps
// the choice as about.look; with none, the website is the standard one.
import {SPEC_LOOKS} from './look-specs.js';

export const LOOKS = {
	weekly: {name: 'Serif weekly', colour: 'crimson',
		words: 'A centred nameplate, fine rules and a close-set list of contents grouped by kind of article.'},
	blocks: {name: 'Colour blocks', colour: 'navy',
		words: 'A very large nameplate, solid blocks of deep colour, feature panels and each summary first.'},
	summary: {name: 'Summary list', colour: 'plum',
		words: 'A solid bar across the top, plain headlines, the main results under each title and a quiet article page.'},
	magazine: {name: 'Picture magazine', colour: 'blue',
		words: 'A black and white masthead, large covers and every article shown with a picture.'},
	ledger: {name: 'Ledger', colour: 'green',
		words: 'A small nameplate over a double rule, and the contents set as the rows of a table with the pages in their own column.'},
	rail: {name: 'Side rail', colour: 'teal',
		words: 'The nameplate and menu stand in a column of deep colour at the side while the text is read.'},
	poster: {name: 'Poster', colour: 'rust',
		words: 'A nameplate too large to miss, black headlines in a heavy condensed face and one hard stripe of colour.'},
	notebook: {name: 'Notebook', colour: 'indigo',
		words: 'Squared paper behind the text, labels in a typewriter face and a thick tab on the edge of every entry.'},
	stream: {name: 'Timeline', colour: 'burgundy',
		words: 'A quiet centred nameplate, a menu of pills and the articles set down a line of dates, each beside its day.'},
	digest: {name: 'Digest', colour: 'slate',
		words: 'A slim bar and close-set columns of short entries, for a journal with a great many articles.'},
	lecture: {name: 'Lecture', colour: 'olive',
		words: 'A centred title page and one column the width of a spoken sentence, set large in a book serif.'},
	atlas: {name: 'Atlas', colour: 'ochre',
		words: 'The menu laid out as a board of squares, and every entry with the people on the left and the title beside them.'},
	...SPEC_LOOKS,
};

/** The chosen look's key, or '' for the standard website */
export const lookOf = (journal) => (Object.hasOwn(LOOKS, journal.about?.look ?? '') ? journal.about.look : '');
