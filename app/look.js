// The demo's choice of colours and reading direction.
import {saved, keep} from './shell.js';

const $ = (selector) => document.querySelector(selector);

export function look() {
	const theme = $('#theme');
	const direction = $('#direction');
	theme.value = saved('theme', 'harbour');
	direction.checked = saved('direction', 'ltr') === 'rtl';
	const apply = () => {
		document.documentElement.dataset.theme = theme.value;
		document.documentElement.dir = direction.checked ? 'rtl' : 'ltr';
		keep('theme', theme.value);
		keep('direction', document.documentElement.dir);
	};
	theme.addEventListener('change', apply);
	direction.addEventListener('change', apply);
	apply();
}
