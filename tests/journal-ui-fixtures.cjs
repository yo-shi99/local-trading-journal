// Select the actual editor pane and open its disclosures before filling a field.
async function revealJournalField(page, selector) {
  await page.locator('#trade-form').waitFor();
  await page.evaluate(selector => {
    const field = document.querySelector(selector);
    if (!field?.closest('#trade-form')) return;
    const mode = field.closest('#update-import') ? 'import' :
      field.closest('#journal-manual-fields,.journal-manual-actions') ? 'manual' : null;
    if (mode && document.getElementById('trade-form').dataset.entryMode !== mode) {
      document.querySelector('#trade-form button[data-entry-mode="' + mode + '"]').click();
    }
    for (let node = field.parentElement; node && node.id !== 'trade-form'; node = node.parentElement) {
      if (node instanceof HTMLDetailsElement) node.open = true;
    }
  },selector);
}

module.exports = { revealJournalField };
