# Build the same scene in Qt and in the early device source-kit check.
# Script mode needs only the generated TV input, CMake and Git.
cmake_minimum_required(VERSION 3.21)
if(CMAKE_SCRIPT_MODE_FILE)
  set(HOME_SERVICE ON)
  set(HOME_GARDEN_VIEW ON)
  set(HOME_DEVICE ON)
endif()

function(apply_home_patch)
  find_package(Git REQUIRED)
  if(NOT CMAKE_SCRIPT_MODE_FILE)
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${ARGN})
  endif()
  execute_process(COMMAND "${GIT_EXECUTABLE}" apply --no-index --whitespace=error ${ARGN}
    WORKING_DIRECTORY "${scene}" COMMAND_ERROR_IS_FATAL ANY)
endfunction()

configure_file("${KIT}/tv/Home.qml" "${scene}/Home.qml" COPYONLY)
if(HOME_LOCAL_API OR HOME_SERVICE)
  apply_home_patch("${CMAKE_CURRENT_LIST_DIR}/scene.patch")
endif()
# Apply scaling to the scene, preserving the TV session's original coordinate system.
file(READ "${scene}/Home.qml" original)
string(REPLACE "anchors.centerIn: parent\n        clip: true"
  "anchors.centerIn: parent\n        scale: Math.min(win.width/width,win.height/height)\n        clip: true"
  adjusted "${original}")
if(adjusted STREQUAL original)
  message(FATAL_ERROR "Check the Home scene's scaling contract")
endif()
file(WRITE "${scene}/Home.qml" "${adjusted}")

if(HOME_GARDEN_VIEW)
  set(view "${CMAKE_CURRENT_LIST_DIR}/../garden-view")
  if(HOME_SERVICE)
    apply_home_patch("${view}/live.patch" "${view}/conversations.patch")
  else()
    apply_home_patch("${view}/home.patch")
  endif()
endif()
if(HOME_DEVICE)
  apply_home_patch("${CMAKE_CURRENT_LIST_DIR}/wifi.patch")
endif()
