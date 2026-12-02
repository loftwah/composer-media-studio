// MIT. Filters the already authorised project list without a network request.
const search = document.querySelector('#mcp-project-search');
const searchPanel = document.querySelector('[data-project-search]');
const noResults = document.querySelector('[data-project-no-results]');
const selection = document.querySelector('[data-project-selection]');
const allow = document.querySelector('[data-project-allow]');
const choices = Array.from(document.querySelectorAll('[data-project-choice]'), (row) => {
  const name = row.querySelector('span').textContent;
  return { row, control: row.querySelector('input'), name, key: searchKey(name) };
});

function searchKey(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

function updateChoices() {
  const terms = searchKey(search.value).trim().split(/\s+/).filter(Boolean);
  let matches = 0;
  let selected = '';
  for (const choice of choices) {
    const match = terms.every((term) => choice.key.includes(term));
    if (match) matches++;
    if (choice.control.checked) selected = choice.name;
    choice.row.hidden = !match && !choice.control.checked;
  }
  noResults.hidden = matches > 0;
  const message = selected ? 'Selected project: ' + selected : '';
  if (selection.textContent !== message) selection.textContent = message;
  selection.hidden = !selected;
  allow.disabled = !selected;
}

search.addEventListener('input', updateChoices);
search.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') event.preventDefault();
});
document.querySelector('#mcp-project-list').addEventListener('change', updateChoices);
window.addEventListener('pageshow', updateChoices);
searchPanel.hidden = choices.length < 6;
updateChoices();
