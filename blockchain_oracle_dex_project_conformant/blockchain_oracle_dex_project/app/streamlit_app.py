from __future__ import annotations

import json
import os
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Dict, Tuple

import streamlit as st
from web3 import Web3

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS_DIR = ROOT / "artifacts" / "contracts"
DEFAULT_DEPLOYMENT = ROOT / "deployments" / "chainlink-mainnet-fork.json"
ZERO_ADDRESS = "0x0000000000000000000000000000000000000000"


def load_artifact(contract_file: str, contract_name: str) -> dict:
    artifact_path = ARTIFACTS_DIR / contract_file / f"{contract_name}.json"
    with artifact_path.open("r", encoding="utf-8") as f:
        return json.load(f)


def load_deployment(path_str: str) -> dict:
    with open(path_str, "r", encoding="utf-8") as f:
        return json.load(f)


def to_units(amount_text: str, decimals: int) -> int:
    amount = Decimal(amount_text)
    scaled = amount * (Decimal(10) ** decimals)
    return int(scaled)


def from_units(amount: int, decimals: int) -> Decimal:
    return Decimal(amount) / (Decimal(10) ** decimals)


def format_decimal(value: Decimal, places: int = 6) -> str:
    quant = Decimal(10) ** -places
    return f"{value.quantize(quant):,}"


def shorten_address(address: str) -> str:
    if not address or address == ZERO_ADDRESS:
        return "Native ETH"
    return f"{address[:8]}...{address[-6:]}"


def connect_web3(rpc_url: str) -> Web3:
    w3 = Web3(Web3.HTTPProvider(rpc_url))
    if not w3.is_connected():
        raise RuntimeError("Could not connect to the blockchain RPC.")
    return w3


def get_contract(w3: Web3, address: str, contract_file: str, contract_name: str):
    artifact = load_artifact(contract_file, contract_name)
    checksum = Web3.to_checksum_address(address)
    return w3.eth.contract(address=checksum, abi=artifact["abi"])


def build_and_send_transaction(w3: Web3, account, tx_data: dict) -> str:
    tx = dict(tx_data)
    tx["nonce"] = w3.eth.get_transaction_count(account.address, "pending")
    tx.setdefault("chainId", w3.eth.chain_id)

    fee_fields_present = any(
        key in tx for key in ("gasPrice", "maxFeePerGas", "maxPriorityFeePerGas")
    )

    if "gas" not in tx:
        try:
            tx["gas"] = w3.eth.estimate_gas(tx)
        except Exception:
            tx["gas"] = 500_000

    if not fee_fields_present:
        try:
            latest_block = w3.eth.get_block("latest")
            base_fee = latest_block.get("baseFeePerGas")
        except Exception:
            base_fee = None

        if base_fee is not None:
            priority_fee = w3.to_wei(1, "gwei")
            tx["maxPriorityFeePerGas"] = priority_fee
            tx["maxFeePerGas"] = int(base_fee) * 2 + priority_fee
            tx["type"] = 2
        else:
            tx["gasPrice"] = w3.eth.gas_price
    elif "gasPrice" in tx and ("maxFeePerGas" in tx or "maxPriorityFeePerGas" in tx):
        tx.pop("gasPrice", None)
        tx.setdefault("type", 2)

    tx = {k: v for k, v in tx.items() if v is not None}

    signed = account.sign_transaction(tx)
    tx_hash = w3.eth.send_raw_transaction(signed.raw_transaction)
    receipt = w3.eth.wait_for_transaction_receipt(tx_hash)
    return receipt.transactionHash.hex()


def token_decimals(token_contract) -> int:
    return int(token_contract.functions.decimals().call())


def get_feed_metadata(deployment: dict, symbol: str) -> Tuple[str, str, int | None]:
    feed_cfg = deployment.get("feedConfig", {}).get(symbol, {})
    source_kind = feed_cfg.get("primarySourceKind") or (
        "local-mock" if not feed_cfg else "configured-feed"
    )
    primary_feed = feed_cfg.get("primaryFeed", "")
    heartbeat = feed_cfg.get("heartbeatSeconds")
    return source_kind, primary_feed, heartbeat


def get_prices(oracle, deployment: dict) -> Dict[str, Tuple[Decimal, str, str, int | None]]:
    prices = {}
    for symbol, address in deployment["tokens"].items():
        price_e8, feed_used, _ = oracle.functions.getBestPrice(address).call()
        source_kind, primary_feed, heartbeat = get_feed_metadata(deployment, symbol)
        if primary_feed and feed_used.lower() != primary_feed.lower():
            source_kind = deployment.get("feedConfig", {}).get(symbol, {}).get(
                "fallbackSourceKind", "fallback"
            )
        prices[symbol] = (
            Decimal(price_e8) / Decimal(10**8),
            feed_used,
            source_kind,
            heartbeat,
        )
    return prices


def get_wallet_balances(w3: Web3, account_address: str, deployment: dict) -> Dict[str, Decimal]:
    balances: Dict[str, Decimal] = {}
    balances["ETH"] = Decimal(w3.eth.get_balance(account_address)) / Decimal(10**18)

    token_artifact = ("SimpleERC20.sol", "SimpleERC20")
    for symbol, address in deployment["tokens"].items():
        if symbol == "ETH":
            continue
        token = get_contract(w3, address, *token_artifact)
        decimals = token_decimals(token)
        raw = token.functions.balanceOf(account_address).call()
        balances[symbol] = from_units(raw, decimals)
    return balances


def get_dex_reserves(w3: Web3, dex, deployment: dict) -> Dict[str, Decimal]:
    reserves: Dict[str, Decimal] = {}
    reserves["ETH"] = Decimal(w3.eth.get_balance(dex.address)) / Decimal(10**18)

    token_artifact = ("SimpleERC20.sol", "SimpleERC20")
    for symbol, address in deployment["tokens"].items():
        if symbol == "ETH":
            continue
        token = get_contract(w3, address, *token_artifact)
        decimals = token_decimals(token)
        raw = token.functions.balanceOf(dex.address).call()
        reserves[symbol] = from_units(raw, decimals)
    return reserves


st.set_page_config(page_title="Oracle DEX Demo", page_icon="⛓️", layout="wide")
st.title("⛓️ Oracle-Powered Multi-Pair Exchange Demo")

with st.sidebar:
    st.header("Connection")
    rpc_url = st.text_input("RPC URL", value=os.getenv("RPC_URL", "http://127.0.0.1:8545"))
    private_key = st.text_input(
        "Private key",
        type="password",
        value=os.getenv(
            "DEPLOYER_PRIVATE_KEY",
            "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
        ),
    )
    deployment_path = st.text_input("Deployment file", value=str(DEFAULT_DEPLOYMENT))

try:
    deployment = load_deployment(deployment_path)
    w3 = connect_web3(rpc_url)
    account = w3.eth.account.from_key(private_key)

    dex = get_contract(w3, deployment["dex"], "OracleDex.sol", "OracleDex")
    oracle = get_contract(w3, deployment["oracle"], "OracleRouter.sol", "OracleRouter")

    mode = deployment.get("mode", "local-demo")
    source_network = deployment.get("sourceNetwork", "local")
    st.success(f"Connected to chain ID {w3.eth.chain_id} as {account.address}")
    st.caption(f"Deployment mode: {mode} | Source network for prices: {source_network}")

    col1, col2 = st.columns(2)

    with col1:
        st.subheader("Live Oracle Prices")
        prices = get_prices(oracle, deployment)
        price_rows = []
        for symbol, (price, feed_used, source_kind, heartbeat) in prices.items():
            price_rows.append(
                {
                    "Asset": symbol,
                    "USD Price": float(price),
                    "Feed Source": source_kind,
                    "Feed Used": shorten_address(feed_used),
                    "Heartbeat(s)": heartbeat or "-",
                }
            )
        st.dataframe(price_rows, use_container_width=True)

    with col2:
        st.subheader("Wallet Balances")
        balances = get_wallet_balances(w3, account.address, deployment)
        bal_rows = [{"Asset": k, "Balance": float(v)} for k, v in balances.items()]
        st.dataframe(bal_rows, use_container_width=True)

    st.subheader("DEX Reserves")
    reserves = get_dex_reserves(w3, dex, deployment)
    reserve_rows = [{"Asset": k, "Reserve": float(v)} for k, v in reserves.items()]
    st.dataframe(reserve_rows, use_container_width=True)

    st.subheader("Swap Tokens")

    symbols = list(deployment["tokens"].keys())
    swap_col1, swap_col2, swap_col3 = st.columns([1, 1, 1.2])

    with swap_col1:
        token_in_symbol = st.selectbox("Token In", options=symbols, index=1 if "USDC" in symbols else 0)
    with swap_col2:
        default_out = symbols.index("ETH") if "ETH" in symbols else 0
        token_out_symbol = st.selectbox("Token Out", options=symbols, index=default_out)
    with swap_col3:
        amount_in_text = st.text_input("Amount In", value="100")

    token_in = deployment["tokens"][token_in_symbol]
    token_out = deployment["tokens"][token_out_symbol]

    token_artifact = ("SimpleERC20.sol", "SimpleERC20")
    token_in_decimals = 18 if token_in_symbol == "ETH" else token_decimals(get_contract(w3, token_in, *token_artifact))
    token_out_decimals = 18 if token_out_symbol == "ETH" else token_decimals(get_contract(w3, token_out, *token_artifact))

    if token_in_symbol == token_out_symbol:
        st.warning("Please choose two different assets.")
    else:
        try:
            amount_in_units = to_units(amount_in_text, token_in_decimals)
            _, fee, net = dex.functions.quoteSwap(token_in, token_out, amount_in_units).call()

            st.info(
                f"Quote: {amount_in_text} {token_in_symbol} -> "
                f"{format_decimal(from_units(net, token_out_decimals), 8)} {token_out_symbol} "
                f"(fee: {format_decimal(from_units(fee, token_out_decimals), 8)} {token_out_symbol})"
            )

            action_col1, action_col2 = st.columns(2)

            if token_in_symbol != "ETH":
                token_in_contract = get_contract(w3, token_in, *token_artifact)
                current_allowance = token_in_contract.functions.allowance(account.address, dex.address).call()
                st.caption(f"Current allowance: {format_decimal(from_units(current_allowance, token_in_decimals), 6)} {token_in_symbol}")

                with action_col1:
                    if st.button("Approve token"):
                        tx = token_in_contract.functions.approve(dex.address, amount_in_units).build_transaction(
                            {"from": account.address}
                        )
                        tx_hash = build_and_send_transaction(w3, account, tx)
                        st.success(f"Approve successful. Tx: {tx_hash}")

            with action_col2:
                if st.button("Execute swap"):
                    tx_kwargs = {"from": account.address}
                    if token_in_symbol == "ETH":
                        tx_kwargs["value"] = amount_in_units

                    deadline = w3.eth.get_block('latest')['timestamp'] + 120
                    tx = dex.functions.swapExactInput(token_in, token_out, amount_in_units, 0, deadline).build_transaction(tx_kwargs)
                    tx_hash = build_and_send_transaction(w3, account, tx)
                    st.success(f"Swap successful. Tx: {tx_hash}")

        except (InvalidOperation, ValueError):
            st.error("Please enter a valid numeric amount.")
        except Exception as exc:
            st.error(f"Could not create quote or execute action: {exc}")

except Exception as exc:
    st.error(f"Setup error: {exc}")
    st.stop()
