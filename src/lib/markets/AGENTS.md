# Markets search

- Markets opts into local home-order-book suggestions from `searchHomeMarkets`, rendered before outside research matches; other research screens retain their existing search. Why: Seeds' own markets must be findable without relying on an external catalog.
- Local suggestions and the Markets table share `matchesMarketSearch`, ignoring whitespace in coin names for search only. Why: spaced compound names must not produce a suggestion and an empty table, or vice versa.