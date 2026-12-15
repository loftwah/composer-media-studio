// MIT. Filter the rendered instructions locally. Without JS, every guide still opens.
const guide = document.querySelector<HTMLDetailsElement>("#task-finder");
if (guide) {
  const search = guide.querySelector<HTMLInputElement>("input")!;
  const reset = guide.querySelector<HTMLButtonElement>("button")!;
  const status = guide.querySelector<HTMLElement>("[role=status]")!;
  const ignore = new Set(guide.dataset.ignore?.split(" "));
  const tasks = [...guide.querySelectorAll<HTMLDetailsElement>("[data-terms]")].map(node => ({
    node, terms: node.dataset.terms!.split(" "),
  }));
  const filter = () => {
    const query = (search.value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(term => !ignore.has(term));
    let total = 0;
    for (const {node, terms} of tasks) {
      node.hidden = !query.every(word => terms.some(term => term.startsWith(word)));
      if (!node.hidden) total++;
    }
    for (const {node} of tasks) node.open = !node.hidden && total <= 3;
    status.textContent = total === 0 ? "No matching tasks. Try fewer words." : total === 1 ? "1 task" : total + " tasks";
  };
  search.addEventListener("input", filter);
  reset.addEventListener("click", () => {
    search.value = "";
    filter();
    search.focus();
  });
  guide.querySelector<HTMLElement>("[data-filter]")!.hidden = false;
  filter();
}
export {};
