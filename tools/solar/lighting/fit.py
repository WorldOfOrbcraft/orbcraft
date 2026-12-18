"""Chebyshev interpolation on Chebyshev-Lobatto nodes, so adjacent segments share their end values."""
import numpy as np


def nodes(n):
  """x_k = cos(pi k / n), k = 0..n, from +1 to -1."""
  return np.cos(np.pi * np.arange(n + 1) / n)


def coefficients(values):
  """Coefficients c_0..c_n (plain sum f = sum c_j T_j) of the interpolant through values at nodes(n), per column."""
  values = np.asarray(values, dtype=float)
  n = values.shape[0] - 1
  k = np.arange(n + 1)
  w = np.ones(n + 1)
  w[0] = w[-1] = 0.5
  basis = np.cos(np.pi * np.outer(k, k) / n)  # [j, k]
  c = (2.0 / n) * basis @ (w[:, None] * values)
  c[0] *= 0.5
  c[-1] *= 0.5
  return c


def evaluate(c, x):
  """Clenshaw evaluation of sum c_j T_j(x) for coefficient columns c[j, :] at scalar or array x."""
  x = np.asarray(x, dtype=float)[..., None]
  b1 = np.zeros(x.shape[:-1] + c.shape[1:])
  b2 = np.zeros_like(b1)
  for j in range(c.shape[0] - 1, 0, -1):
    b1, b2 = 2 * x * b1 - b2 + c[j], b1
  return x * b1 - b2 + c[0]
