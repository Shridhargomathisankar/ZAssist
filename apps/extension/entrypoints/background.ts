export default defineBackground(() => {
  const enableSidePanelOnClick = async () => {
    try {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    } catch (error) {
      console.error('[ZAssist] Failed to set side panel behavior:', error);
    }
  };

  void enableSidePanelOnClick();

  chrome.runtime.onInstalled.addListener(() => {
    void enableSidePanelOnClick();
  });
});
