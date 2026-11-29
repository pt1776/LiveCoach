export default defineBackground(() => {
  // Clicking the toolbar icon opens the LiveCoach side panel.
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('setPanelBehavior failed', err));
});
