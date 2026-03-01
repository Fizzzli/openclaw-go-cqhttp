# go-cqhttp Channel Plugin - Development Notes

## Current Status

✅ **WebSocket Server**: Starts successfully, no auto-restart loop
✅ **Message Reception**: Receives messages from go-cqhttp clients
✅ **Message Routing**: Routes messages to agent via `PluginRuntime` API
✅ **Access Control**: DM and group policies with allowlists

**Implementation Reference**: Feishu plugin (`@openclaw/feishu`)

## Access Control

### DM (Direct Message) Policies

Configure `dmPolicy` to control who can send DMs to the bot:

| Policy | Description |
|--------|-------------|
| `pairing` (default) | Users must be approved via pairing code |
| `allowlist` | Only users in `allowFrom` can send DMs |
| `open` | Any user can send DMs (recommended for public bots) |
| `disabled` | Block all DMs |

**Example Configuration:**
```json
{
  "channels": {
    "go-cqhttp": {
      "dmPolicy": "allowlist",
      "allowFrom": ["416638654", "123456789"],
      "accounts": {
        "default": {
          "dmPolicy": "open",
          "allowFrom": ["*"]
        }
      }
    }
  }
}
```

### Group Policies

Configure `groupPolicy` to control which groups the bot responds to:

| Policy | Description |
|--------|-------------|
| `open` (default) | Bot responds in all groups |
| `allowlist` | Bot only responds in groups listed in `groupAllowFrom` |
| `disabled` | Bot ignores all group messages |

**Example Configuration:**
```json
{
  "channels": {
    "go-cqhttp": {
      "groupPolicy": "allowlist",
      "groupAllowFrom": ["123456789", "987654321"],
      "groupSenderAllowFrom": ["416638654"],
      "requireMention": true,
      "groups": {
        "123456789": {
          "enabled": true,
          "requireMention": false,
          "tools": {
            "enabled": true,
            "allow": ["search", "weather"]
          }
        },
        "*": {
          "enabled": false
        }
      }
    }
  }
}
```

### Access Control Flow

**DM Messages:**
```
收到消息 → 检查 dmPolicy
  ├─ disabled → 拒绝
  ├─ open → 允许
  ├─ allowlist → 检查 allowFrom
  └─ pairing → 检查是否已配对
```

**Group Messages:**
```
收到消息 → 检查 groupPolicy
  ├─ disabled → 拒绝
  ├─ open → 允许（可选检查 groupAllowFrom）
  └─ allowlist → 检查 groupAllowFrom
       ↓
  检查 groupSenderAllowFrom（可选）
       ↓
  检查 @mention（如果 requireMention=true）
```

### Restriction Notices

When a user is blocked by access control, they receive an automatic notice:

- **DM blocked**: "🔐 Access restricted. Your QQ number is not in the allowlist..."
- **Group disabled**: Message is silently ignored
- **Pairing required**: "🔐 Access restricted. Please contact the owner..."

## Architecture

go-cqhttp 插件使用 **反向 WebSocket (Reverse WebSocket)** 模式：
- OpenClaw Gateway 启动 WebSocket 服务器（默认 `ws://0.0.0.0:8080`）
- go-cqhttp 客户端主动连接到 Gateway
- 消息通过 WebSocket 双向传输

## File Structure

```
extensions/go-cqhttp/
├── index.ts              # 插件入口
├── package.json
├── src/
│   ├── channel.ts        # Channel 插件定义 + 访问控制
│   ├── runtime.ts        # WebSocket 服务器
│   ├── schema.ts         # 配置 Schema
│   ├── policy.ts         # 访问控制策略
│   └── reply-dispatcher.ts # 回复发送
└── README.dev.md
```

## Key Components

### 1. policy.ts - Access Control

**核心函数：**
- `isGoCqhttpDmAllowed()` - 检查 DM 是否允许
- `isGoCqhttpGroupAllowed()` - 检查群组是否允许
- `isGoCqhttpGroupSenderAllowed()` - 检查群内发送者是否允许
- `resolveGoCqhttpAllowlistMatch()` - 白名单匹配
- `buildPairingReply()` - 生成限制通知消息

### 2. reply-dispatcher.ts - Message Delivery

使用 `PluginRuntime.channel.reply.createReplyDispatcherWithTyping()` 创建调度器，`deliver` 回调通过 go-cqhttp API 发送回复。

## Configuration Examples

### Public Bot (Open DMs)
```json
{
  "channels": {
    "go-cqhttp": {
      "dmPolicy": "open",
      "allowFrom": ["*"],
      "groupPolicy": "open"
    }
  }
}
```

### Private Bot (Allowlist Only)
```json
{
  "channels": {
    "go-cqhttp": {
      "dmPolicy": "allowlist",
      "allowFrom": ["416638654", "123456789"],
      "groupPolicy": "disabled"
    }
  }
}
```

### Group-Specific Config
```json
{
  "channels": {
    "go-cqhttp": {
      "groupPolicy": "open",
      "requireMention": true,
      "groups": {
        "123456": {
          "enabled": true,
          "requireMention": false,
          "tools": { "enabled": true }
        },
        "789012": {
          "enabled": false
        }
      }
    }
  }
}
```

## Testing

### Test Access Control

```bash
# 1. Set dmPolicy to allowlist with specific QQ
# 2. Send message from allowed QQ → should work
# 3. Send message from other QQ → should receive restriction notice

# 4. Set groupPolicy to allowlist with specific group
# 5. Send message from allowed group → should work
# 6. Send message from other group → should be ignored
```

### Debug Logs

```bash
# Enable verbose logging
OPENCLAW_DEBUG_HEALTH=1 openclaw health

# Check access control logs
[go-cqhttp:default] ✓ Access granted. Routing to agent: main
[go-cqhttp:default] ⛔ DM from 123456 not allowed: sender not in allowlist
[go-cqhttp:default] ⛔ Group 789012 not allowed: group not in allowlist
```

## Security Considerations

1. **QQ Numbers vs Display Names**: Access control uses QQ numbers (immutable), not display names (changeable)
2. **Wildcard Caution**: `allowFrom: ["*"]` allows ANY user - use carefully
3. **Group Sender Control**: Use `groupSenderAllowFrom` to restrict specific users in allowed groups
4. **Pairing Mode**: Requires manual approval via `openclaw pairing approve go-cqhttp <code>`

## Links

- [go-cqhttp 官方文档](https://docs.go-cqhttp.org/)
- [OpenClaw Plugin SDK](/app/src/plugin-sdk/)
- [Feishu Plugin](/app/extensions/feishu/)
