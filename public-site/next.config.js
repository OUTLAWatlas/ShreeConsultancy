/** @type {import('next').NextConfig} */
module.exports = {
  // Builds to ./out as plain HTML/CSS/JS with no Node server behind it.
  // Cloudflare then serves those files as static assets, which are free
  // and unmetered — a request for a page never invokes a Worker at all.
  output: 'export',

  // next/image's optimiser needs a server. Nothing here uses next/image
  // today; this keeps the build honest if something starts to.
  images: { unoptimized: true },
};
