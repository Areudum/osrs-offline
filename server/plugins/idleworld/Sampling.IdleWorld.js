"use strict";

/**
 * Repeatable sampling for the Idle World's away maths: runs `fn` `count` times with Math.random
 * swapped for a fixed-seed generator, so the same level, tool and resource always give the same
 * rate (and tests see the same numbers). The skills' own roll code is what gets sampled.
 */
function sampled(count, fn) {
  const original = Math.random;
  let seed = 0x2545f491;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  try {
    for (let i = 0; i < count; i++) fn(Math.random);
  } finally {
    Math.random = original;
  }
}

module.exports = { sampled, SAMPLES: 4000 };
