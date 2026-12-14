const search = document.querySelector<HTMLInputElement>('#search')!;
const bodies = Array.from(document.querySelectorAll('details'));
search.addEventListener('input', () => {
  const query = search.value.trim().toLowerCase();
  let shown = 0;
  for (const body of bodies) {
    body.hidden = !body.querySelector('summary')!.textContent!.toLowerCase().includes(query);
    if (!body.hidden) shown++;
  }
  document.getElementById('count')!.textContent = shown + ' / ' + bodies.length;
});
