async function fetchStatus() {
  try {
    const res = await fetch('/api/admin/status');
    const data = await res.json();
    
    const badge = document.getElementById('status-badge');
    if (data.browserReady) {
      badge.className = 'status-badge on'; badge.textContent = 'ONLINE';
    } else {
      badge.className = 'status-badge'; badge.textContent = 'OFFLINE';
    }
    
    document.getElementById('queue-size').textContent = data.queueSize;
    document.getElementById('total-jobs').textContent = data.totalJobs;
    document.getElementById('port-info').textContent = data.port;
    document.getElementById('key-info').textContent = `Bearer ${data.apiKey}`;
  } catch (err) {
    console.error('Cannot reach server:', err);
  }
}

async function toggleApi(action) {
  const btn = document.getElementById(`btn-${action}`);
  const oldText = btn.textContent;
  btn.textContent = 'Wait...';
  try {
    await fetch(`/api/admin/${action}`, { method: 'POST' });
  } catch (err) {
    console.error('Action failed:', err);
  } finally {
    btn.textContent = oldText;
    fetchStatus();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btn-start').addEventListener('click', () => toggleApi('start'));
  document.getElementById('btn-stop').addEventListener('click', () => toggleApi('stop'));
  
  fetchStatus();
  setInterval(fetchStatus, 2000);
});
