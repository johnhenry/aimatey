import { describe, expect, it } from 'vitest';
import { maskIdentifiers } from '@johnhenry/aimatey-errors';

const ARN = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc';

describe('maskIdentifiers()', () => {
  it.each([
    [
      'User: arn:aws:iam::123456789012:user/team/jane.doe is not authorized to perform: bedrock:InvokeModel on resource: arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-x-v1:0',
      'User: arn:aws:iam::[account]:user/[name] is not authorized to perform: bedrock:InvokeModel on resource: arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-x-v1:0',
    ],
    [
      'arn:aws-us-gov:sts::123456789012:assumed-role/Admin/jane@example.com.',
      'arn:aws-us-gov:sts::[account]:assumed-role/[name].',
    ],
    [ARN, ARN.replace('123456789012', '[account]')],
    [encodeURIComponent(ARN), encodeURIComponent(ARN).replace('123456789012', '[account]')],
    [
      encodeURIComponent('arn:aws:iam::123456789012:role/Admin'),
      'arn%3Aaws%3Aiam%3A%3A[account]%3Arole%2F[name]',
    ],
    ['No access for account 123456789012', 'No access for account [account]'],
    ['{"accountId":"123456789012"}', '{"accountId":"[account]"}'],
    ['account ID: 1234-5678-9012', 'account ID: [account]'],
    [
      "Quota exceeded for consumer 'project_number:987654321'",
      "Quota exceeded for consumer 'project_number:[project]'",
    ],
    ['It is off in project 987654321.', 'It is off in project [project].'],
    [
      'projects/my-shop-prod/locations/us-central1/publishers/google/models/gemini-x',
      'projects/[project]/locations/us-central1/publishers/google/models/gemini-x',
    ],
    [
      'Rate limit for gpt-x in organization org-AbCdEf123456 on tokens per min',
      'Rate limit for gpt-x in organization org-[id] on tokens per min',
    ],
    ['Project `proj_AbCdEf123456` has no access', 'Project `proj_[id]` has no access'],
    ['subscription 0f8fad5b-d9cb-469f-a165-70867728950e is off', 'subscription [id] is off'],
    ['Ask jane.doe@example.com for access', 'Ask [email] for access'],
    ['Incorrect API key provided: sk-proj-ab12********wxyz.', 'Incorrect API key provided: [key].'],
    ['Incorrect API key: sk-...wxyz', 'Incorrect API key: [key]'],
    ['Your key ****wxyz is not valid', 'Your key [key] is not valid'],
    ['The key ending in wxyz is off', 'The key ending in [key] is off'],
    ['connect ECONNREFUSED 10.1.2.3:8080', 'connect ECONNREFUSED [address]'],
    ['172.20.1.2 and 192.168.0.4.', '[address] and [address].'],
    ['connect to fd12:3456:789a::1 failed', 'connect to [address] failed'],
    ['getaddrinfo ENOTFOUND llm.prod.svc.cluster.local', 'getaddrinfo ENOTFOUND [host]'],
    ['getaddrinfo ENOTFOUND vllm', 'getaddrinfo ENOTFOUND [host]'],
    ['No answer from http://vllm:8000/v1', 'No answer from http://[host]/v1'],
    [
      'wss://jane:pw@vllm:80 and http://llm.prod.internal/v1.',
      'wss://[name]@[host] and http://[host]/v1.',
    ],
    ['llm.internal:8080 is down', '[host] is down'],
    [
      'Permission denied on resource project my-proj-1.',
      'Permission denied on resource project [project].',
    ],
    [
      'It has not been used in project my-proj-1 before',
      'It has not been used in project [project] before',
    ],
    ["Consumer 'project:my-proj-1'", "Consumer 'project:[project]'"],
    [
      'https://console.example.com/api?project=my-proj-1',
      'https://console.example.com/api?project=[project]',
    ],
    ['Project ID: my-proj-1', 'Project ID: [project]'],
    ['project pre-prod-1, projects/pre-prod', 'project [project], projects/[project]'],
    ['project read-api-7', 'project [project]'],
    ['projects%2Fmy-proj-1', 'projects%2F[project]'],
    ['the account with ID 123456789012', 'the account with ID [account]'],
    [
      'awsAccountId=123456789012, aws_account_id: 123456789012',
      'awsAccountId=[account], aws_account_id: [account]',
    ],
    [
      '123456789012.dkr.ecr.us-east-1.amazonaws.com/a',
      '[account].dkr.ecr.us-east-1.amazonaws.com/a',
    ],
    [
      "The client with object id '0f8fad5b-d9cb-469f-a165-70867728950e'",
      "The client with object id '[id]'",
    ],
    ['appid=0f8fad5b-d9cb-469f-a165-70867728950e', 'appid=[id]'],
    ['tenant ID is 0f8fad5b-d9cb-469f-a165-70867728950e', 'tenant ID is [id]'],
    ['Wrong key: abcd...wxyz', 'Wrong key: [key]'],
    ['The key ends with wxyz', 'The key ends with [key]'],
    ['"arn:aws:iam::123456789012:user\\/jane\\/x"', '"arn:aws:iam::[account]:user\\/[name]"'],
    ['[/Users/jane/x], file:///home/jane', '[/Users/[name]/x], file:///home/[name]'],
    ['/mnt/c/Users/jane/x', '/mnt/c/Users/[name]/x'],
    [
      'C:\\Users\\jane\\x and C:\\\\Users\\\\jane\\\\x',
      'C:\\Users\\[name]\\x and C:\\\\Users\\\\[name]\\\\x',
    ],
    ['Cannot open /Users/jane/models/a.gguf', 'Cannot open /Users/[name]/models/a.gguf'],
  ])('%s', (text, masked) => {
    expect(maskIdentifiers(text)).toBe(masked);
    expect(maskIdentifiers(masked)).toBe(masked);
  });

  it.each([
    "This model's maximum context length is 128000 tokens. However, you requested 200012 tokens.",
    'max_tokens: 200000 > 8192, which is the maximum for claude-3-5-sonnet-20241022',
    'Limit 100000000000, Used 123456789012, Requested 12. Try again in 7.66s.',
    'messages.1.content.0.tool_result.tool_use_id: Field required',
    'The model `gpt-4o-mini-2024-07-18` does not exist or you do not have access to it.',
    'us.anthropic.claude-3-5-sonnet-20240620-v1:0 is not in us-east-1',
    'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
    'Request id: req_011CSHoEeqs5C35K2UUqR7Fy, x-request-id 0f8fad5b-d9cb-469f-a165-70867728950e',
    'meta-llama/Llama-3.3-70B-Instruct-Turbo and @cf/meta/llama-3.1-8b-instruct',
    '`temperature` and `top_p` cannot both be specified for this model',
    'Your account has 20241022 tokens left of 123456 for this project',
    'Tool names have to match ^[a-zA-Z0-9_-]{1,128}$ and tool_choice.type "auto"',
    'See https://docs.example.com/errors/api-errors or http://localhost:11434/api',
    'Version 1.10.1.2 of the user-agent, org-wide setting, 8.8.8.8',
    'Wait... the answer is **bold**, and key=value',
    'image/png;base64,iVBORw0KGgo= is over 5 MB: 5242880 bytes',
    'Set max_tokens...then retry with input_audio...data',
    'Unexpected token ending in position 5',
    'A JSON key ending with a comma, an object key ends with whitespace',
    'The limit of a project per-minute, a project (read-only) and a project pay-as-you-go',
    'Limit for this project 1000000 tokens per minute',
    'No model sk-learn-pipeline',
    'google.rpc.INTERNAL, error.internal and config.local',
    'Needs version 10.1.2.3 or later',
    'See https://platform.example.com/settings/organization/projects/new and the project settings',
    'The project does not have access to model gpt-4o-mini',
    'GET https://api.example.com/home/page',
    'The primary key is required, and key-value pairs are not',
  ])('stays: %s', (text) => {
    expect(maskIdentifiers(text)).toBe(text);
  });

  // One quadratic pattern alone takes longer than this
  it('takes no long time for a text made for it', { timeout: 60_000 }, () => {
    const parts = ['a', '-', '*', '.', 'a.', 'a@', 'arn:aws', 'arn:', 'fd12:', 'key ', 'key'];
    const start = performance.now();
    for (const part of [...parts, '/home/', 'sk-', 'account ', '1', '10.', 'a***', ' ', "'"]) {
      maskIdentifiers(part.repeat(200_000 / part.length));
      maskIdentifiers(`sk-${part.repeat(200_000 / part.length)}`);
    }
    expect(performance.now() - start).toBeLessThan(30_000);
  });
});
