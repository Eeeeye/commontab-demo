import {
  Contract,
  Interface,
  Wallet,
  ZeroAddress,
  ZeroHash,
  dnsEncode,
  hexlify,
  namehash,
  randomBytes,
} from "./ethers.js";
import {
  registrarAddress,
  factoryAddress,
  resolverImplementation,
  ensFeeToken,
  RESOLVER,
} from "./sepolia-network.mjs?release=8d530217b1bf";

const records = new Interface([
  "function initialize((address account,uint256 roleBitmap)[],bytes[])",
  "function setAddress(bytes,uint256,bytes)",
  "function setText(bytes,string,string)",
  "function text(bytes32,string) view returns(string)",
]);
const universal = new Interface([
  "function resolve(bytes,bytes) view returns(bytes,address)",
]);
const feeToken = new Interface([
  "function mint(address,uint256)",
  "function approve(address,uint256)",
]);

export async function prepareReserveIdentity(rpc, at, endpoint, call) {
  const owner = Wallet.createRandom(),
    signer = Wallet.createRandom();
  const label = "reserve" + hexlify(randomBytes(5)).slice(2),
    name = label + ".eth";
  const wire = dnsEncode(name),
    node = namehash(name),
    secret = hexlify(randomBytes(32));
  const registrar = new Contract(
    registrarAddress,
    [
      "function makeCommitment(string,address,bytes32,address,address,uint64,bytes32) view returns(bytes32)",
      "function MIN_COMMITMENT_AGE() view returns(uint64)",
      "function getRegisterPrice(string,uint64,address) view returns(uint256,uint256)",
      "function commit(bytes32)",
      "function register(string,address,bytes32,address,address,uint64,address,bytes32)",
    ],
    rpc,
  );
  const factory = new Contract(
    factoryAddress,
    [
      "function deployProxy(address,uint256,bytes) returns(address)",
      "function predictProxyAddress(address,uint256) view returns(address)",
    ],
    rpc,
  );
  const duration = 365 * 86400;
  const [resolver, price, age] = await Promise.all([
    factory.predictProxyAddress(owner.address, BigInt(secret), at),
    registrar.getRegisterPrice(label, duration, ensFeeToken, at),
    registrar.MIN_COMMITMENT_AGE(at),
  ]);
  const commitment = await registrar.makeCommitment(
    label,
    owner.address,
    secret,
    ZeroAddress,
    resolver,
    duration,
    ZeroHash,
    at,
  );
  const fee = price[0] + price[1];
  const init = records.encodeFunctionData("initialize", [
    [
      [owner.address, 1n],
      [signer.address, 1n << 4n],
    ],
    [],
  ]);
  const textArgs = [node, "agent-endpoint[web]"];
  return {
    name,
    wire,
    node,
    signer,
    owner: owner.address,
    age: Number(age),
    prepare: [
      call(
        "deploy ENS resolver",
        owner.address,
        factoryAddress,
        factory.interface,
        "deployProxy",
        [resolverImplementation, BigInt(secret), init],
      ),
      call(
        "mint ENS practice fee",
        owner.address,
        ensFeeToken,
        feeToken,
        "mint",
        [owner.address, fee],
      ),
      call(
        "approve ENS practice fee",
        owner.address,
        ensFeeToken,
        feeToken,
        "approve",
        [registrarAddress, fee],
      ),
      call(
        "commit ENS name",
        owner.address,
        registrarAddress,
        registrar.interface,
        "commit",
        [commitment],
      ),
    ],
    register: [
      call(
        "register ENS name",
        owner.address,
        registrarAddress,
        registrar.interface,
        "register",
        [
          label,
          owner.address,
          secret,
          ZeroAddress,
          resolver,
          duration,
          ensFeeToken,
          ZeroHash,
        ],
      ),
      call("set ENS signer", owner.address, resolver, records, "setAddress", [
        wire,
        60,
        signer.address,
      ]),
      call(
        "publish funding endpoint",
        signer.address,
        resolver,
        records,
        "setText",
        [wire, "agent-endpoint[web]", endpoint],
      ),
    ],
    readEndpoint: call(
      "read funding endpoint",
      owner.address,
      RESOLVER,
      universal,
      "resolve",
      [wire, records.encodeFunctionData("text", textArgs)],
    ),
    decodeEndpoint(result) {
      const [data] = universal.decodeFunctionResult(
        "resolve",
        result.returnData,
      );
      return records.decodeFunctionResult("text", data)[0];
    },
  };
}
