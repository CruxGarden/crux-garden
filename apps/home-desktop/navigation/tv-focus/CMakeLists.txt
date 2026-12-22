cmake_minimum_required(VERSION 3.21)
project(CruxTvFocus LANGUAGES C)
if(NOT CMAKE_SYSTEM_NAME STREQUAL "Linux")
  message(FATAL_ERROR "crux-tv-focus requires a Linux Wayland session")
endif()

find_package(PkgConfig REQUIRED)
pkg_check_modules(WAYLAND_CLIENT REQUIRED IMPORTED_TARGET wayland-client)
find_program(WAYLAND_SCANNER wayland-scanner REQUIRED)
# https://gitlab.freedesktop.org/wlroots/wlr-protocols/-/tree/master/unstable
# Vendored verbatim for offline builds. See LICENSE.wlr-protocols.
set(protocol "${CMAKE_CURRENT_SOURCE_DIR}/wlr-foreign-toplevel-management-unstable-v1.xml")
set(header "${CMAKE_CURRENT_BINARY_DIR}/toplevel-client.h")
set(source "${CMAKE_CURRENT_BINARY_DIR}/toplevel-protocol.c")
add_custom_command(OUTPUT "${header}" "${source}"
  COMMAND "${WAYLAND_SCANNER}" client-header "${protocol}" "${header}"
  COMMAND "${WAYLAND_SCANNER}" private-code "${protocol}" "${source}"
  DEPENDS "${protocol}" VERBATIM)
add_executable(crux-tv-focus focus.c "${header}" "${source}")
target_compile_features(crux-tv-focus PRIVATE c_std_11)
target_include_directories(crux-tv-focus PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(crux-tv-focus PRIVATE PkgConfig::WAYLAND_CLIENT)
