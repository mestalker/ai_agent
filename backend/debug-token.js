const dotenv = require('dotenv');
dotenv.config();

const API_TOKEN = process.env.KOZI_API_TOKEN;

console.log('=== TOKEN DEBUG INFO ===');
console.log('Token exists:', !!API_TOKEN);
console.log('Token length:', API_TOKEN?.length || 0);
console.log('Token first 30 chars:', API_TOKEN?.substring(0, 30) || 'N/A');
console.log('Token last 10 chars:', API_TOKEN?.substring(API_TOKEN.length - 10) || 'N/A');
console.log('Has leading/trailing spaces:', API_TOKEN !== API_TOKEN?.trim());
console.log('Token (full):', API_TOKEN);

async function testAPI() {
  const headerFormats = [
    { name: 'Bearer in Authorization', headers: { Authorization: `Bearer ${API_TOKEN}` } },
    { name: 'Token in Authorization', headers: { Authorization: `Token ${API_TOKEN}` } },
    { name: 'Raw token in Authorization', headers: { Authorization: API_TOKEN } },
    { name: 'x-access-token header', headers: { 'x-access-token': API_TOKEN } },
    { name: 'x-auth-token header', headers: { 'x-auth-token': API_TOKEN } },
    { name: 'token header', headers: { token: API_TOKEN } },
    { name: 'api-token header', headers: { 'api-token': API_TOKEN } },
    { name: 'auth-token header', headers: { 'auth-token': API_TOKEN } },
  ];

  for (const format of headerFormats) {
    try {
      console.log(`\n=== TESTING: ${format.name} ===`);

      const response = await fetch('http://apis.kozi.rw/name_and_id', {
        method: 'GET',
        headers: {
          ...format.headers,
          'Content-Type': 'application/json',
        },
      });

      console.log('Status:', response.status, response.statusText);

      if (response.ok) {
        const data = await response.json();
        console.log('✅✅✅ SUCCESS! This format works! ✅✅✅');
        console.log('Received data:', Array.isArray(data) ? `${data.length} items` : data);
        console.log('\n🎯 USE THIS HEADER FORMAT:');
        console.log(JSON.stringify(format.headers, null, 2));
        break;
      } else {
        const errorText = await response.text();
        console.log('❌ Failed:', errorText);
      }
    } catch (error) {
      console.error('❌ Request error:', error);
    }
  }
}

testAPI();
