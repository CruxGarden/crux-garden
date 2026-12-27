import hashlib
import unittest

from promote_tests import BASE, GROUPS, promote, required


def fixture(group, number):
    is_os = group in ("x86_64", "arm64")
    base = BASE + (f"os/{number}/{group}/" if is_os else f"{group}/0.1.{number}/")
    files = {name: "content" for name in required(group, number)}
    files["sources.txt"] = "example"
    sha = lambda text: hashlib.sha256(text.encode()).hexdigest()
    files["SHA256SUMS"] = "".join(f"{sha(text)}  {name}\n" for name, text in files.items())
    files["TESTING.txt"] = "unsigned test build"
    return ([{"url": base + name, "bytes": len(text), "sha256": sha(text)}
             for name, text in files.items()], lambda url: files[url.removeprefix(base)])


class TestPromotions(unittest.TestCase):
    def test_independent_slots(self):
        index = {"schema": 1}
        for n, group in enumerate(GROUPS, 10):
            index = promote(index, group, n, *fixture(group, n))
            self.assertEqual(index, promote(index, group, n, *fixture(group, n)))
            with self.assertRaises(ValueError):
                promote(index, group, n - 1, *fixture(group, n - 1))
        self.assertEqual(index, {"schema": 1, "home": 10, "installer": 11,
                                 "x86_64": {"run": 12, "bytes": 7},
                                 "arm64": {"run": 13, "bytes": 7}})

    def test_require_complete_and_matching_uploads(self):
        rows, read = fixture("home", 5)
        for bad in (rows[1:], rows + rows[:1], [{**rows[0], "sha256": "0"*64}, *rows[1:]],
                    [*rows, {**rows[0], "url": BASE + "home/0.1.5/../bad"}]):
            with self.assertRaises(ValueError):
                promote({"schema": 1}, "home", 5, bad, read)
        with self.assertRaises(ValueError):
            promote({"schema": 1}, "home", 5, rows, lambda _: "different")
        with self.assertRaises(ValueError):
            promote({"schema": 1}, "arm64", 5, *fixture("x86_64", 5))
        with self.assertRaises(ValueError):
            promote({"schema": 1}, "home", 6, rows, read)
        with self.assertRaises(ValueError):
            promote({"schema": 1, "preview": 2}, "home", 5, rows, read)


if __name__ == "__main__":
    unittest.main()
