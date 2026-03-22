import dotenv from 'dotenv';
dotenv.config();

const API_KEY = process.env.API_KEY || '';
const PORT = process.env.PORT || 3000;
const BASE_URL = `http://127.0.0.1:${PORT}/api`;

const headers = {
  'Content-Type': 'application/json'
};
if (API_KEY) {
  headers['Authorization'] = `Bearer ${API_KEY}`;
}

async function runTest() {
  try {
    console.log('1. Checking Server Status...');
    // Base status is protected under generic root or admin, wait, /api/status is protected?
    // Let's check /api/admin/status
    const statusRes = await fetch(`${BASE_URL}/admin/status`);
    console.log(`Status (${statusRes.status}):`, await statusRes.json());
    console.log('');

    console.log('2. Starting Playwright Browser...');
    const startRes = await fetch(`${BASE_URL}/admin/start`, { method: 'POST' });
    console.log(`Start Browser (${startRes.status}):`, await startRes.json());
    console.log('');
    
    // The server ensures the browser is ready before returning from /api/admin/start
    // Let's just give a short pause just in case for internal state to settle.
    await new Promise(resolve => setTimeout(resolve, 2000));

    console.log('3. Sending Test Prompt to Queue...');
    const promptRes = await fetch(`${BASE_URL}/prompt`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: 'Say "Hello, World!" briefly. Just a test.'
      })
    });
    
    const job = await promptRes.json();
    console.log(`Prompt Job Response (${promptRes.status}):`, job);
    
    if (promptRes.status !== 200) {
      console.error('Test failed: Proxy returned an error.');
      process.exit(1);
    }
    
    console.log('\nTest Completed Successfully! The job was accepted.');
    
  } catch (err) {
    console.error('Test failed with exception:', err);
    process.exit(1);
  }
}

runTest();
