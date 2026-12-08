/** @type {import('next').NextConfig} */
module.exports = {
  // Builds to ./out as plain HTML/CSS/JS. Every page renders in the
  // browser and fetches its own data from the API Worker, so there is no
  // Node server here to pay for or keep alive.
  //
  // Note what this moves: the shell HTML is now public, and the session
  // cookie is checked by the API Worker on every request instead of by
  // Next middleware before the HTML is served. That is the right trade —
  // the bundle contains no client data, only the code to ask for it, and
  // the API refuses to answer without a valid session.
  output: 'export',
  images: { unoptimized: true },
};
