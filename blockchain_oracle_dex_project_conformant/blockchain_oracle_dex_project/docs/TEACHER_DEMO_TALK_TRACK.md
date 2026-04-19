# Teacher Demo Talk Track

## Opening
"My project is an oracle-powered decentralized exchange prototype. It fetches real-world crypto prices through an oracle layer and uses those prices to exchange one crypto asset for another."

## Show architecture
"There are two main Solidity contracts:
1. OracleRouter
2. OracleDex

The OracleRouter fetches prices from a primary oracle and a fallback oracle.
The OracleDex uses those prices to calculate swap outputs."

## Show prices
"These are the live prices currently read by the smart contract."

## Show swap
"Now I will exchange 100 USDC into ETH.
The contract reads:
- USDC/USD
- ETH/USD
Then it calculates the correct ETH amount and transfers it."

## Show multiple pairs
"Now I can also do DAI to USDT, or WBTC to ETH.
This proves the exchange is not limited to one pair."

## Show oracle dependency
"Now I will change the ETH price feed.
After refresh, the quote changes.
This proves the exchange rate is oracle-driven, not hardcoded."

## Close
"This satisfies the oracle requirement, the exchange requirement, and the advanced requirement of multiple and arbitrary token pairs."
