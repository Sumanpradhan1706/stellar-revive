// Only the Pages build swaps the two HTML entry locations.
const pages = import.meta.env.MODE === 'pages';
export const demo = pages ? '/dashboard/' : '../index.html';
export const mark = pages ? '/mark.svg' : './mark.svg';
