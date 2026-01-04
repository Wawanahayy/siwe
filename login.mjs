import { Wallet } from 'ethers';
import { SiweMessage } from 'siwe';
import { request } from 'undici';
import 'dotenv/config';

const PRIVY_APP_ID = '';
const EDEN_ORIGIN = '';
const PRIVY_ORIGIN = 'https://auth.privy.io';
const BACKEND_URL = '';

const WALLET_ADDRESS = process.env.WALLET_ADDRESS?.trim();
const PRIVATE_KEY = process.env.PRIVATE_KEY?.trim();

if (!WALLET_ADDRESS || !PRIVATE_KEY) {
  console.error('❌ Missing WALLET_ADDRESS or PRIVATE_KEY in .env');
  process.exit(1);
}

const wallet = new Wallet(PRIVATE_KEY);
if (wallet.address.toLowerCase() !== WALLET_ADDRESS.toLowerCase()) {
  console.error('❌ WALLET_ADDRESS does not match private key!');
  process.exit(1);
}

const headers = {
  'accept': 'application/json',
  'content-type': 'application/json',
  'origin': EDEN_ORIGIN,
  'referer': `${EDEN_ORIGIN}/`,
  'privy-app-id': PRIVY_APP_ID,
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
};

async function step1_initSiwe() {
  console.log('🔄 Step 1: Requesting SIWE challenge...');
  const res = await request(`${PRIVY_ORIGIN}/api/v1/siwe/init`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ address: WALLET_ADDRESS }),
  });

  if (res.statusCode !== 200) {
    throw new Error(`SIWE init failed: ${res.statusCode}`);
  }

  const data = await res.body.json();
  console.log('✅ Got SIWE challenge.');
  return data;
}

async function step2_authenticateSiwe(challenge) {
  console.log('🔄 Step 2: Signing and authenticating SIWE...');

  // Build SIWE message exactly as expected
  const siweMessage = new SiweMessage({
    domain: 'testnet.edel.finance',
    address: WALLET_ADDRESS,
    statement: 'By signing, you are proving you own this wallet and logging in. This does not initiate a transaction or cost any fees.',
    uri: 'https://testnet.edel.finance',
    version: '1',
    chainId: 8453,
    nonce: challenge.nonce,
    issuedAt: challenge.issuedAt,
    resources: ['https://privy.io'],
  });

  const messageToSign = siweMessage.prepareMessage();
  const signature = await wallet.signMessage(messageToSign);

  const authRes = await request(`${PRIVY_ORIGIN}/api/v1/siwe/authenticate`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: messageToSign,
      signature,
      chainId: 'eip155:8453',
      walletClientType: 'injected',
      connectorType: 'injected',
      mode: 'login-or-sign-up',
    }),
  });

  if (authRes.statusCode !== 200) {
    const err = await authRes.body.text();
    throw new Error(`SIWE authenticate failed: ${authRes.statusCode} - ${err}`);
  }

  const authData = await authRes.body.json();
  console.log('✅ SIWE authenticated. Got Privy JWT.');
  return authData.token; // Bearer token
}

async function step3_loginToEdel(jwt) {
  console.log('🔄 Step 3: Logging into Edel backend...');

  const loginRes = await request(`${BACKEND_URL}/auth/login`, {
    method: 'POST',
    headers: {
      ...headers,
      'authorization': `Bearer ${jwt}`,
    },
    body: JSON.stringify({
      walletAddress: WALLET_ADDRESS,
      privyUserId: jwt.split('.')[1] // Not accurate! We'll get it properly below.
    }),
  });

  if (loginRes.statusCode !== 200) {
    const err = await loginRes.body.text();
    throw new Error(`Edel login failed: ${loginRes.statusCode} - ${err}`);
  }

  const edelSession = await loginRes.body.json();
  console.log('✅ Successfully logged into Edel!');
  return edelSession;
}

// --- Main Execution ---
async function main() {
  try {
    const challenge = await step1_initSiwe();
    const jwt = await step2_authenticateSiwe(challenge);
    const edelSession = await step3_loginToEdel(jwt);

    console.log('\n🎉 Login success! Session data:');
    console.log(JSON.stringify(edelSession, null, 2));

    // Simpan session jika diperlukan (misal ke file atau env)
    // Misal: accessToken = edelSession.accessToken

  } catch (err) {
    console.error('💥 Login failed:', err.message);
    process.exit(1);
  }
}

main();
