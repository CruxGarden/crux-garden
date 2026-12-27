cmake_minimum_required(VERSION 3.22)
project(OwnerCheck LANGUAGES CXX)
find_package(Qt6 REQUIRED COMPONENTS QuickTest Quick Multimedia Network)
set(CMAKE_AUTOMOC ON)
set(CMAKE_CXX_STANDARD 20)
set(view "${KIT}/apps/home-desktop/garden-view")
if(OWNER_HANDOFF)
    set(entry handoff.cpp)
else()
    set(entry main.cpp)
endif()
# FileSession owns the visit sessions even when the test never opens a
# call. Run AUTOMOC on their QObject headers just as the desktop target does.
add_executable(owner-check "${entry}" "${view}/FileSession.h"
    "${view}/VisitDisplaySession.h" "${view}/VisitLinkSession.h"
    "${view}/VisitPlayback.h" "${view}/VisitMicrophone.h" "${view}/VisitCamera.h")
target_include_directories(owner-check PRIVATE "${view}" "${KIT}/apps/home-desktop")
target_compile_definitions(owner-check PRIVATE HOME_SERVICE=1)
target_link_libraries(owner-check PRIVATE Qt6::QuickTest Qt6::Quick Qt6::Multimedia Qt6::Network)
if(APPLE)
    target_link_libraries(owner-check PRIVATE "-framework CoreFoundation" "-framework CoreGraphics" "-framework ImageIO")
endif()
