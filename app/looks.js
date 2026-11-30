// The looks a manager can choose for the public website. A look changes the
// nameplate, the layout of the pages, the type and the drawn covers; the colour
// stays a setting of its own, and each look only suggests one. The journal keeps
// the choice as about.look; with none, the website is the standard one.

export const LOOKS = {
	weekly: {name: 'Serif weekly', colour: 'crimson',
		words: 'A centred nameplate, fine rules and a close-set list of contents grouped by kind of article.'},
	blocks: {name: 'Colour blocks', colour: 'navy',
		words: 'A very large nameplate, solid blocks of deep colour, feature panels and each summary first.'},
	summary: {name: 'Summary list', colour: 'plum',
		words: 'A solid bar across the top, plain headlines, the main results under each title and a quiet article page.'},
	magazine: {name: 'Picture magazine', colour: 'blue',
		words: 'A black and white masthead, large covers and every article shown with a picture.'},
};

/** The chosen look's key, or '' for the standard website */
export const lookOf = (journal) => (Object.hasOwn(LOOKS, journal.about?.look ?? '') ? journal.about.look : '');
