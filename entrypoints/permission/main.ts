const status = document.getElementById('status')!;
document.getElementById('allow')!.addEventListener('click', async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    status.textContent = 'Microphone allowed. You can close this tab and click Retry in the LiveCoach panel.';
  } catch (err) {
    status.textContent = `Microphone was not allowed (${(err as Error).name}). Click the icon in the address bar to change it, then try again.`;
  }
});
