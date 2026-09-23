/**
 * The length and collection bounds every validator reads.
 *
 * Part of the split of the former 1 905-line `domain/mcpServer.ts`. The modules are
 * banded by the dependency order of the original declarations (the helper graph is
 * braided, so a cut by line ranges could not be acyclic); no symbol changed name or kind.
 */
export const MCP_SERVER_ID_MAX_LENGTH = 96;

export const MCP_SERVER_NAME_MAX_LENGTH = 120;

export const MCP_SERVER_DESCRIPTION_MAX_LENGTH = 1_000;

export const MCP_SERVER_COMMAND_MAX_LENGTH = 500;

export const MCP_SERVER_ARGUMENT_MAX_LENGTH = 1_000;

export const MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH = 4_096;

export const MCP_SERVER_URL_MAX_LENGTH = 2_048;

export const MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH = 120;

export const MCP_SERVER_TRANSIENT_VALUE_MAX_LENGTH = 8_192;

export const MCP_SERVER_SUMMARY_MAX_LENGTH = 500;

export const MCP_SERVER_DIAGNOSTIC_DETAIL_MAX_LENGTH = 2_000;

export const MCP_SERVER_TOOL_DESCRIPTION_MAX_LENGTH = 1_000;

export const MCP_SERVER_TOOL_PROPERTY_DESCRIPTION_MAX_LENGTH = 500;

export const MCP_SERVER_TOOL_ENUM_VALUE_MAX_LENGTH = 240;

export const MCP_SERVER_MAX_SERVERS = 100;

export const MCP_SERVER_MAX_INSTALLED_SOURCES = 100;

export const MCP_SERVER_MAX_ARGUMENTS = 64;

export const MCP_SERVER_MAX_CONFIGURED_VALUES = 64;

export const MCP_SERVER_MAX_DIAGNOSTIC_CHECKS = 32;

export const MCP_SERVER_MAX_TOOLS = 100;

export const MCP_SERVER_MAX_TOOL_PROPERTIES = 64;

export const MCP_SERVER_MAX_TOOL_ENUM_VALUES = 32;
