// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {HandshakeSend, IStablecoin} from "../src/HandshakeSend.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @notice Deploys HandshakeSend.
///   - Aevum testnet (44005) and `make fork` (440050): uses the real tUSD8.
///   - `make anvil` (31337) only: deploys MockUSD8 first.
///   MIN_TIMEOUT (seconds, env, default 60 for the demo deploy; use 600 in production), MAX_TIMEOUT (default 7 days).
contract DeployHandshake is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external returns (HandshakeSend hs, address token) {
        uint40 minTimeout = uint40(vm.envOr("MIN_TIMEOUT", uint256(60)));
        uint40 maxTimeout = uint40(vm.envOr("MAX_TIMEOUT", uint256(7 days)));
        vm.startBroadcast();
        if (AEVUM_TUSD8.code.length > 0) {
            token = AEVUM_TUSD8;
        } else {
            require(block.chainid == 31337, "tUSD8 not found on this chain (Aevum testnet is 44005).");
            token = address(new MockUSD8());
        }
        hs = new HandshakeSend(IStablecoin(token), minTimeout, maxTimeout);
        vm.stopBroadcast();
        console.log("chainId       ", block.chainid);
        console.log("token         ", token);
        console.log("HandshakeSend ", address(hs));
    }
}
