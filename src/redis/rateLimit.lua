local window, tokens, active = KEYS[1], KEYS[2], KEYS[3]
local now, id = tonumber(ARGV[1]), ARGV[2]
local rpm, tpm, concurrent, estimate = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6])
for _,old in ipairs(redis.call('ZRANGEBYSCORE',window,0,now-60000)) do
  redis.call('HDEL',tokens,old)
end
redis.call('ZREMRANGEBYSCORE',window,0,now-60000)
redis.call('ZREMRANGEBYSCORE',active,0,now)
local count = redis.call('ZCARD',window)
if count >= rpm then return {'rpm',count} end
if concurrent > 0 and redis.call('ZCARD',active)>=concurrent then return {'concurrency',count} end
if tpm > 0 then
  local total = estimate
  for _,n in ipairs(redis.call('HVALS',tokens)) do total=total+tonumber(n) end
  if total>tpm then return {'tpm',count} end
end
redis.call('ZADD',window,now,id)
redis.call('HSET',tokens,id,estimate)
redis.call('ZADD',active,now+180000,id)
redis.call('EXPIRE',window,65)
redis.call('EXPIRE',tokens,65)
redis.call('EXPIRE',active,185)
return {'ok',count+1}
