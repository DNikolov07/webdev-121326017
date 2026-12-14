const oidc = require('openid-client');

const productionCallback = 'https://webdev-121326017.onrender.com/auth/google/callback';
const localCallback = 'http://localhost:3000/auth/google/callback';

function createGoogleClient(env, production, transport) {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret, GOOGLE_REDIRECT_URI: uri } = env;
  if (!id?.trim() || !secret?.trim() || uri !== (production ? productionCallback : localCallback)) return null;

  // Pin Google's metadata. No discovery request or network dependency at startup.
  const config = new oidc.Configuration({
    issuer: 'https://accounts.google.com',
    authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    token_endpoint: 'https://oauth2.googleapis.com/token',
    jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
  }, id, { id_token_signed_response_alg: 'RS256', [oidc.clockTolerance]: 0 }, oidc.ClientSecretPost(secret));
  config.timeout = 5;
  if (transport) config[oidc.customFetch] = transport;
  oidc.enableNonRepudiationChecks(config);

  return {
    origin: new URL(uri).origin,
    async start({ state, nonce, verifier }) {
      return oidc.buildAuthorizationUrl(config, {
        redirect_uri: uri, response_type: 'code', scope: 'openid email', state, nonce,
        code_challenge_method: 'S256', code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      }).href;
    },
    async exchange(code, { state, nonce, verifier }) {
      // The route has already checked state and rejected duplicate parameters.
      const callback = new URL(uri);
      callback.search = new URLSearchParams({ code, state });
      const tokens = await oidc.authorizationCodeGrant(config, callback, {
        expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (claims.azp !== undefined && claims.azp !== id) throw new Error('Wrong authorized party');
      return claims;
    },
  };
}

module.exports = { createGoogleClient };
