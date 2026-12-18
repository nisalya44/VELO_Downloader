const status = document.getElementById('status')
const guideButton = document.getElementById('guide')

document.getElementById('start').addEventListener('click', () => window.veloWelcome.close())

guideButton.addEventListener('click', async () => {
  guideButton.disabled = true
  status.textContent = ''
  try {
    const result = await window.veloWelcome.saveGuide()
    if (result && result.ok) status.textContent = 'Saved. The guide is in the folder you chose.'
    else if (result && result.canceled) status.textContent = ''
    else status.textContent = 'Could not save the guide. Please try again.'
  } catch {
    status.textContent = 'Could not save the guide. Please try again.'
  } finally {
    guideButton.disabled = false
  }
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.veloWelcome.close()
})
